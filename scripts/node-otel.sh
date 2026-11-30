#!/usr/bin/env sh
# Запуск приложения с preload-модулем OpenTelemetry.
#
# Нужен для `nest start --watch --exec`: Nest CLI подставляет бинарник и путь к
# скомпилированному main.js, поэтому аргументы node (`--require`) протащить
# иначе нельзя. В проде используется прямой запуск:
#   node --require ./dist/telemetry/register.js dist/main.js
set -eu

exec node --require ./dist/telemetry/register.js "$@"
