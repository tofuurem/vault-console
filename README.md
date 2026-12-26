# Vault Console

Self-hosted веб-интерфейс для HashiCorp Vault Community: работа с KV v2 и
визуальное управление доступом пользователей `userpass` и сервисных учёток AppRole.

## Содержание

- [Возможности](#возможности)
- [Поддерживаемый scope](#поддерживаемый-scope)
- [Быстрый запуск](#быстрый-запуск)
- [Опубликованный образ](#опубликованный-образ)
- [Документация](#документация)
- [Безопасность](#безопасность)

## Возможности

- **KV v2:** mounts, папки, exact-path и рекурсивный поиск, вложенный JSON,
  версии, metadata/config, write-only CAS и одиночные или bulk-операции вплоть
  до полного удаления ключа или KV-хранилища со всеми версиями.
- **Secrets engines:** включение KV v2, Database, Transit, PKI и SSH, настройка lease TTL и отключение подключённых движков.
  Рабочие пространства для Database (connections, роли, динамические и
  статические учётные данные, leases), Transit (ключи, версии, шифрование,
  подпись, HMAC), PKI (root/intermediate CA, issuers, роли, выпуск и отзыв
  сертификатов с разбором X.509 в браузере, CRL и tidy) и SSH (signing CA,
  роли, подпись ключей с разбором сертификата, OTP). Остальные engines
  открываются в универсальном браузере путей.
- **Управление доступом:** пользователи `userpass`, Identity groups,
  визуальные роли и ACL policies с Review перед применением. В Service accounts можно создать AppRole, выдать и отозвать отдельные Secret ID.
- **Рабочий интерфейс:** нативный autofill для `userpass`, настраиваемый
  Inspector, Command palette, избранное, недавние пути и светлая/тёмная тема.
- **Обзор и навигация:** страница Overview, сортируемая таблица с Updated,
  Version и Owner, горячие клавиши и метка окружения (например `PROD`).
- **Секреты:** редактор полей с генератором паролей, копирование CLI-команды
  и экспорт в `.env`, вкладка «кто имеет доступ», одноразовая передача
  секрета через Vault response wrapping.
- **Журнал действий:** раздел Activity по Vault file audit device с поиском и
  фильтрами (опциональный сервис `vault-console-audit`).
- **Unseal после рестарта:** страница `/unseal` для пошагового ввода долей
  ключа несколькими операторами, с прогрессом, сбросом попытки и подсказками,
  без сохранения ключей.
- **Текущая сессия:** TTL в шапке, ручное и автоматическое продление,
  безопасное копирование token, revoke-self, локальный sign-out и экстренный
  Seal Vault.
- **Least privilege:** интерфейс показывает только доступные текущему Vault
  token разделы и действия; окончательное решение всегда принимает Vault.
- **Защищённый runtime:** обязательные strict/complexity/coverage/audit gates и
  non-root read-only production-контейнер с матрицей Vault 2.2.3, 2.2.2 и 2.1.2.

## Поддерживаемый scope

Проект ориентирован на self-hosted Vault Community: KV v2, Database, Transit,
PKI, SSH, `userpass` и AppRole. Облачные secrets engines (AWS, Azure, GCP и другие)
доступны только через универсальный браузер путей; OIDC и аналитика аудита
пока не поддерживаются.

## Быстрый запуск

Vault и UI должны находиться в общей Docker network. По умолчанию используется
`caddy_net`, а Vault доступен внутри неё как `http://vault:8200`.

```bash
git clone https://github.com/tofuurem/vault-console.git
cd vault-console
cp .env.example .env
docker compose up -d --build
curl --fail http://127.0.0.1:8080/healthz
```

Перед запуском проверьте в `.env` значения `VAULT_DOCKER_NETWORK` и
`VAULT_UPSTREAM`. Compose собирает локальный образ `vault-console:local` и не
изменяет существующий Vault. Production-контейнер работает как non-root,
использует read-only root filesystem, сбрасывает Linux capabilities и оставляет
записываемым только ограниченный `/tmp` tmpfs для runtime-конфига Nginx и CA
bundle.

## Опубликованный образ

Vault Console [0.11.2](https://github.com/tofuurem/vault-console/tree/v0.11.2)
опубликован для `linux/amd64` и `linux/arm64`. Для развёртывания по digest
добавьте эту строку в `.env`.

```dotenv
VAULT_CONSOLE_IMAGE=zot.rabbit666.dev/vault-console:0.11.2@sha256:00b40996a27a5e6f5dafcf0599733090e235f8546d8422135027133901b1ff24
```

[Порядок обновления и отката](USAGE.md#обновление-с-0111-до-0112).
Консоль и дополнительный reader собираются из одних исходников. Обновление
сервера Vault и применение новых политик доступа выполняются отдельно.

Предыдущий образ для отката на `0.11.1` доступен по тому же адресу реестра.

```text
zot.rabbit666.dev/vault-console:0.11.1@sha256:0896369e47c066979129fd2b87690950cac753164103fde00045503297746ca6
```

## Документация

- [USAGE.md](USAGE.md) — установка, Compose, Vault ACL, TLS, unseal,
  обновление и диагностика.
- [Caddy site](deploy/caddy/vault-console.caddy) — отдельный сайт консоли
  рядом с существующим сайтом Vault, без изменений в нём.
- [SECURITY.md](SECURITY.md) — модель безопасности и dependency advisories.
- [Admin policy example](deploy/vault-console-admin-policy.hcl.example) —
  полный шаблон прав оператора, который необходимо сузить под окружение.
- [Daily KV policy example](deploy/vault-console-kv-daily-policy.hcl.example) —
  чтение, запись, обратимое удаление и восстановление в заданном префиксе.
- Отдельные шаблоны для [чтения](deploy/vault-console-kv-read-policy.hcl.example),
  [необратимого удаления](deploy/vault-console-kv-purge-policy.hcl.example)
  и [настройки хранения](deploy/vault-console-kv-config-policy.hcl.example).
- [AppRole policy example](deploy/vault-console-approle-policy.hcl.example) —
  права на управление одной сервисной учёткой и выдачу Secret ID.
- [Engines policy example](deploy/vault-console-engines-policy.hcl.example) —
  права для рабочих пространств Database, Transit, PKI и SSH.

## Безопасность

Vault остаётся единственным источником авторизации. Token хранится только в
`sessionStorage` текущей вкладки. Vault Console не сохраняет пароль `userpass`;
его сохранением и autofill может управлять браузер. Не передавайте credentials,
unseal key или recovery key через Git, `.env`, Compose или proxy headers.

Unseal key shares передаются напрямую в `sys/unseal` и нигде не сохраняются.
Используйте HTTPS, доверенный образ и минимальные Vault policies. Проект
проверяется с HashiCorp Vault Community `2.2.3`, `2.2.2` и `2.1.2`.
