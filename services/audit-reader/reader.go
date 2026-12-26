package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const chunkSize = 64 * 1024

// Page is one newest-first slice of matching events.
type Page struct {
	Events       []Event    `json:"events"`
	ScannedBytes int64      `json:"scannedBytes"`
	Exhausted    bool       `json:"exhausted"`
	NextBefore   *time.Time `json:"nextBefore,omitempty"`
	NextCursor   string     `json:"nextCursor,omitempty"`
}

// Status describes the audit file without reading its contents.
type Status struct {
	Available bool      `json:"available"`
	SizeBytes int64     `json:"sizeBytes"`
	Modified  time.Time `json:"modified,omitempty"`
}

type Reader struct {
	path         string
	maxScanBytes int64
}

func NewReader(path string, maxScanBytes int64) *Reader {
	return &Reader{path: path, maxScanBytes: maxScanBytes}
}

func (r *Reader) Status() Status {
	info, err := os.Stat(r.path)
	if err != nil || !info.Mode().IsRegular() {
		return Status{}
	}
	return Status{Available: true, SizeBytes: info.Size(), Modified: info.ModTime().UTC()}
}

// Search scans the file backwards so the newest events are found first and
// stops after limit matches or maxScanBytes, whichever comes first.
func (r *Reader) Search(ctx context.Context, filter Filter, limit int) (Page, error) {
	if err := ctx.Err(); err != nil {
		return Page{}, err
	}
	file, err := os.Open(r.path)
	if err != nil {
		return Page{}, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return Page{}, err
	}

	page := Page{Events: []Event{}}
	size := info.Size()
	offset := size
	inode := fileIdentity(info)
	if filter.Cursor != "" {
		cursor, err := parseCursor(filter.Cursor)
		if err != nil || cursor.inode != inode || cursor.size > size {
			return page, errStaleCursor
		}
		size, offset = cursor.size, cursor.offset
	}
	start := offset
	var fragments [][]byte
	var fragmentBytes int64
	for offset > 0 {
		if err := ctx.Err(); err != nil {
			return Page{}, err
		}
		remaining := r.maxScanBytes - page.ScannedBytes
		if remaining == 0 {
			boundary := offset + fragmentBytes
			if boundary >= start {
				return page, errScanBudget
			}
			page.NextCursor = newCursor(inode, size, boundary)
			return page, nil
		}
		length := min(int64(chunkSize), offset, remaining)
		offset -= length
		chunk := make([]byte, length)
		if _, err := file.ReadAt(chunk, offset); err != nil {
			if errors.Is(err, io.EOF) {
				return page, errStaleCursor
			}
			return page, err
		}
		page.ScannedBytes += length
		for end := len(chunk); end >= 0; {
			begin := bytes.LastIndexByte(chunk[:end], '\n') + 1
			line := chunk[begin:end]
			end = begin - 1
			if begin == 0 && offset != 0 {
				// Keep the incomplete record in reverse chunk order. A large
				// response must not be copied and rescanned for every chunk.
				fragments = append(fragments, line)
				fragmentBytes += int64(len(line))
				break
			}
			if len(fragments) > 0 {
				if err := ctx.Err(); err != nil {
					return Page{}, err
				}
				fragments = append(fragments, line)
				slices.Reverse(fragments)
				line = bytes.Join(fragments, nil)
				fragments = nil
				fragmentBytes = 0
			}
			position := offset + int64(begin)
			if event, ok := parseEvent(bytes.TrimSpace(line)); ok && filter.matches(event) {
				page.Events = append(page.Events, event)
				page.NextBefore = &event.Time
				if len(page.Events) == limit {
					if position > 0 {
						page.NextCursor = newCursor(inode, size, position)
					} else {
						page.Exhausted = true
					}
					return page, nil
				}
			}
		}
	}
	page.Exhausted = true
	return page, nil
}

var errScanBudget = errors.New("audit log record exceeds the scan budget")

var errStaleCursor = errors.New("audit log changed or cursor is invalid; refresh activity")

type scanCursor struct {
	inode  string
	size   int64
	offset int64
}

func fileIdentity(info os.FileInfo) string {
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return info.Name()
	}
	return fmt.Sprintf("%d-%d", stat.Dev, stat.Ino)
}

func newCursor(inode string, size, offset int64) string {
	return fmt.Sprintf("%s:%d:%d", inode, size, offset)
}

func parseCursor(value string) (scanCursor, error) {
	fields := strings.Split(value, ":")
	if len(fields) != 3 {
		return scanCursor{}, errStaleCursor
	}
	size, sizeErr := strconv.ParseInt(fields[1], 10, 64)
	offset, offsetErr := strconv.ParseInt(fields[2], 10, 64)
	if sizeErr != nil || offsetErr != nil || offset <= 0 || offset > size {
		return scanCursor{}, errStaleCursor
	}
	return scanCursor{inode: fields[0], size: size, offset: offset}, nil
}
