# Change Log

This project adheres to [Semantic Versioning](http://semver.org/).

## 0.17.5

- Fixed server freeze on client disconnect during action processing (by @sofly).

## 0.17.4

- Fixed HTTP errors instead of stopping the server (by @sofly).

## 0.17.3

- **Fixed security issue:** an authenticated client could send actions
  as another user or as `server` ([GHSA-cv63-v27j-fjm7]) (by @sofly).
- Fixed failed authentication disconnecting other client (by @sofly).
- Allowed only one authentication per connection (by @sofly).
- Made `userId`, `clientId`, `nodeId` `undefined` in authenticator (by @sofly).

[GHSA-cv63-v27j-fjm7]: https://github.com/logux/server/security/advisories/GHSA-cv63-v27j-fjm7

## 0.17.2

- Added `ctx.params` types detection from `Server#channel()` pattern.
- Added `ChannelPatternParams` type.
- Fixed `PostgresStore` types.

## 0.17.1

- Fixed broken `pglite` databases but fixing lack of API.

## 0.17 “Engineer-of-Souls”

- Moved to Logux Core 0.12 and Protocol 7.
- Changed `Server#log.add()` to only store and send action.
  Use `Server#process()` to run `access`, `resend` and `process`.
- Changed processing order: action is added to the log and sent to clients
  only after successful processing. Failed actions are not sent.
- Changed `synced` answer to be sent only after processing all actions
  from client’s `sync` message.
- Changed `preadd` log event to be called after processing.
- Renamed `Server#sendAction()` to `Server#sendWithoutProcess()`.
- Removed singular `channel`, `client`, `node` and `user` from meta.
- Removed `meta.status`, `ServerClient#processing` and `SKIP_PROCESS`.
- Added `ProcessingStore` and `processingStore` option.
- Added `Context#signal` to abort callbacks on `queueTimeout`.
- Added `logux/prepare` action before sending the history to the client.
- Added `ready` message after loading client’s subscriptions.
- Added `Server#httpNotFound()`.
- Added `*` support and built-in pages overriding to `Server#http()`.
- Changed `duplicate` report to have only `actionId`.
- Fixed nested `Server#process()` calls waiting for client’s queue.
- Changed `Server#subscribe()` and `Server#process()` to return a promise.
- Reduced dependencies.

### Migration

1. Update clients first: slow actions now delay `synced`.
2. Resolve or remove actions with `waiting` or `error` status from the log.
   Server will process them again.
3. Replace `server.log.add()` with `server.process()` where action must be
   processed. Remove `status: 'processed'` from meta.
4. Move `preadd` input preparation before `server.process()`.
5. Make non-repeatable side effects idempotent by `meta.id`.
   On crash between the effect and the log write server will repeat it.

## 0.16.3

- Fixed broken actio processing queue.

## 0.16.2

- Fixed killing the server process in `pnpm run --parallel` by Ctrl+C.

## 0.16.1

- Fixed name conflicts across Logux types.

## 0.16 “Chasing Wind”

- Added `PostgresStore` to keep the log in PostgreSQL.
- Fixed re-sending client’s own actions back on reconnect.

## 0.15 “Unparalleled Innocence”

- Added Protocol 6 with binary messages support.
- Removed Node.js 20 support.
- Moved to Logux Core 0.11.
- Added actions batching with `syncBatch` option.
- Added array support to `Context#sendBack()`.
- Added `Server#drain()` and `ConnectContext#drain()`.
- Added `meta.added` support to `Server#sendOnConnect()`.
- Added `ServerClient#data` to keep custom data during the connection.
- Added `Server#handleClient()` for custom WebSocket server (by @kinday).
- Made server’s node ID shorter.
- Added `ConnectContext` type export.
- Reduced dependencies.
- Fixed prototype polluting in subscriptions.
- Fixed log output for actions with binary data.
- Fixed types.

## 0.14 “Sliver of Straw”

- Removed Node.js 18 support.
- Removed backend control.
- Moved to number as subprotocol and remove `Context#isSubprotocol()`.
- Moved to Logux Core 0.10 and Logux Protocol 5.
- Changed custom HTTP listener API.
- Added API to use custom Logux server node class.
- Added `Server#sendOnConnect()`.
- Reduced dependencies.
- Changed color auto-detection algorithm to `util.styleText`.
- Fixed brute-force lock issue during tests.

## 0.13.1

- Fixed vulnerability audit by moving to `cookie` 0.7.

## 0.13 “Seven Red Suns”

- Removed Node.js 14 and Node.js 16 support.
- Moved to Logux Core 0.9.
- Added action processing queues (by @VladBrok).
- Added `unauthenticated` event (by @erictheswift).

## 0.12.10

- Fixed another Node.js 14 regression.

## 0.12.9

- Fixed Node.js 14 regression.

## 0.12.8

- Replaced `ip` to fix vulnerability.
- Updated dependencies.

## 0.12.7

- Moved `ip` to `2.x` to fix vulnerability.

## 0.12.6

- Fixed `x/changed` filter in `addSyncMap` (by Eduard Aksamitov).

## 0.12.5

- Fixed async action’s filter in channel (by Eduard Aksamitov).

## 0.12.4

- Fixed docs.

## 0.12.3

- Fixed multiple subscriptions with filters per node (by Eduard Aksamitov).
- Fixed types (by Nikita Galaiko).

## 0.12.2

- Fixed `since` in `load` of `addSyncMap` (by Nikita Galaiko).

## 0.12.1

- Fixed `since` in `initial` of `addSyncMapFilter` (by Nikita Galaiko).

## 0.12 “Looks to the Moon”

- Dropped Node.js 12 support.
- Moved to Logux Core 0.8.
- Moved to `pino` 8.
- Added `disableHttpServer` option.
- Added `return false` support to `load` callback in `addSyncMap`.
- Fixed data loading on subscription on `SyncMap` creation.

## 0.11 “Five Pebbles”

- Added `addSyncMap()` and `addSyncMapFilter()`.
- Added colorization to action ID and client ID (by Bijela Gora).
- Added `TestServer#expectError()`.
- Added `since` to `TestClient#subscribe()`.
- Reduced noise in server log.
- Moved to `pino` 7 (by Bijela Gora).

## 0.10.8

- Fixed test server destroying on fatal error.

## 0.10.7

- Reduced dependencies.

## 0.10.6

- Fixed `Promise` support in channel’s `filter` (by Eduard Aksamitov).
- Replaced `nanocolors` with `picocolors`.

## 0.10.5

- Fixed `Server#http()`.
- Fixed types (by Eduard Aksamitov).

## 0.10.4

- Updated `nanocolors`.

## 0.10.3

- Replaced `colorette` with `nanocolors`.

## 0.10.2

- Fixed `accessAndProcess` on server’s action (by Aleksandr Slepchenkov).
- Added warning about circular reference in action.
- Marked `action` and `meta` in callbacks as read-only.

## 0.10.1

- Fixed channel name parameters parsing (by Aleksandr Slepchenkov).
- Used `LoguxNotFoundError` from `@logux/actions`.

## 0.10 “Doraemon”

- Moved project to ESM-only type. Applications must use ESM too.
- Dropped Node.js 10 support.
- Moved health check to `/health`.
- Added `Server#http()` for custom HTTP processing.
- Added `unsubscribe` callback to `Server#channel` (by @erictheswift).
- Added reverted action to `logux/undo` (by Eduard Aksamitov).
- Added RegExp support to `BaseServer#type()` (by Taras Vozniuk).
- Added `accessAndLoad` and `accessAndProcess` callbacks for REST integration.
- Added `LoguxNotFoundError` error for `accessAndLoad` and `accessAndProcess`.
- Added request functions and `wasNot403()` for REST integration.
- Added `ServerClient#httpHeaders`.
- Added support for returning string from `resend` callback.
- Added `Server#subscribe()` to send `logux/subscribed` action.
- Added `Server#autoloadModules()`.
- Added `fileUrl` option for ESM servers.
- Added `Server#logger` for custom log messages.
- Added `meta.excludeClients`.
- Added `TestServer#expectUndo()`.
- Added `TestServer#expectDenied()`.
- Added `TestClient#received()`.
- Added `TestServer#expectWrongCredentials()`.
- Added `TestClient#clientId` and `TestClient#userId`.
- Added `filter` option to `TestClient#subscribe()`.
- Added Logux logotype to `GET /`.
- Removed `reporter` option (by Aleksandr Slepchenkov).
- Removed `yargs` dependency (by Aleksandr Slepchenkov).
- Fixed `:` symbol support for channel names.
- Fixed types performance by replacing `type` to `interface`.

## 0.9.6

- Update `yargs`.

## 0.9.5

- Fixed sending server’s actions to backend.

## 0.9.4

- Fix using old action’s IDs in `Server#channel→load`.

## 0.9.3

- Do not process actions from `Server#channel→load` in `Server#type`.
- Replace color output library.

## 0.9.2

- Fix cookie support (by Eduard Aksamitov).

## 0.9.1

- Reduce dependencies.

## 0.9 “Robby the Robot”

- Use WebSocket Protocol version 4.
- Use Back-end Protocol version 4.
- Replace `bunyan` logger with `pino` (by Alexander Slepchenkov).
- Clean up logger options (by Alexander Slepchenkov).
- Allow to return actions from `load` callback.
- Add cookie-based authentication.
- Add `Server#process()`.
- Allow to use action creator in `Server#type()`.
- Add `LOGUX_SUBPROTOCOL` and `LOGUX_SUPPORTS` environment variables support.
- Add `Server#autoloadModules()` (by Andrey Berezhnoy).
- Add `Context#headers`.
- Add argument to `TestServer#connect()`.
- Add `auth: false` option to `TestServer`.
- Fix action double sending.
- Fix infinite reconnecting on authentication error.
- Fix multiple servers usage in tests.
- Fix types.

## 0.8.6

- Add `BaseServer#options` types.

## 0.8.5

- `Context#sendBack` returns Promise until action will be re-send and processed.
- Fix `Context#sendBack` typings.

## 0.8.4

- Fix back-end protocol check in HTTP request receiving.

## 0.8.3

- Make node IDs in `TestClient` shorter.

## 0.8.2

- Fix types.

## 0.8.1

- Call `resend` after `access` step in action processing.
- Add special reason for unknown action or channel errors.
- Fix `TestClient` error on unknown action or channel.
- Allow to show log by passing `reporter: "human"` option to `TestServer`.
- Fix calling `resend` on server’s own actions.
- Fix types (by Andrey Berezhnoy).

## 0.8 “Morpheus”

- Rename `init` callback to `load` in `Server#channel()`.
- Add `TestServer` and `TestClient` to test servers.
- Add `filterMeta` helper.
- Fix types.

## 0.7.2

- More flexible types for logger.

## 0.7.1

- Print to the log about denied control requests attempts.
- Fix server options types.
- Return status code 500 on control requests if server has no secret.

## 0.7 “Eliza Cassan”

- Use Logux Core 0.5 and WebSocket Protocol 3.
- Use Back-end Protocol 3.
- Use the same port for WebSocket and control.
- Rename `LOGUX_CONTROL_PASSWORD` to `LOGUX_CONTROL_SECRET`.
- Rename `opts.controlPassword` to `opts.controlSecret`.
- User ID must be always a string.
- Add IP address check for control requests.
- Fix types.

## 0.6.1

- Keep context between steps.
- Fix re-sending actions back to the author.

## 0.6 “Helios”

- Add ES modules support.
- Add TypeScript definitions (by Kirill Neruchev).
- Move API docs from JSDoc to TypeDoc.

## 0.5.3

- Fix Nano Events API.

## 0.5.2

- Fix subscriptions for clients follower.

## 0.5.1

- Fix JSDoc.

## 0.5 “Icarus”

- Add `Context#sendBack()` shortcut.
- Add `finally` callback to `Server#type()`. and `Server#channel()`.
- Add `resend` callback to `Server#type()`.
- Use Backend Protocol 2.
- Deny any re-send meta keys from clients (like `channels`).
- Add singular re-send meta keys support (`channel`, `client`, etc).
- Allow to listen `preadd` and `add` log events in `Server#on()`.
- Use `error` as default reason in `Server#undo()`.
- Set boolean `false` user ID on client IDs like `false:client:uuid`.

## 0.4 “Daedalus”

- Add `.env` support.

## 0.3.4

- Update dependencies.

## 0.3.3

- Improve popular error messages during server launch (by Igor Strebezhev).

## 0.3.2

- Fix backend proxy version (by Dmitry Salahutdinov).
- Clean up code (by Vladimir Schedrin).

## 0.3.1

- Fix support for `unknownAction` and `unknownChannel` commands from backend.

## 0.3 “SHODAN”

- Rename project from `logux-server` to `@logux/server`.
- Rename `meta.nodeIds` to `meta.nodes`.
- Rename `Server#clients` to `Server#connected`.
- Rename `Server#users` to `Server#userIds`.
- Split subscription to `access`, `init`, and `filter` steps.
- Add `ctx` to callbacks.
- Remove Node.js 6 and 8 support.
- `Server.loadOptions` now overrides default options.
- Change default port from `:1337` to `:31337`.
- Use Logux Core 0.3.
- Add brute force protection.
- Add built-in proxy mode.
- Add HTTP health check API.
- Answer `logux/processed` after action processing.
- Add `ServerClient#clientId` and `meta.clients`.
- Add warning about missed action callbacks.

## 0.2.9

- Use `ws` instead of `uWS`.

## 0.2.8

- Add protection against authentication brute force.

## 0.2.7

- Use `uWS` 9.x with Node.js 10 support.

## 0.2.6

- Use `yargs` 11.x.

## 0.2.5

- Allow to have `:` in user ID.

## 0.2.4

- Use `uWS` 9.x.

## 0.2.3

- Fix `key` option with `{ pem: … }` value on Node.js 9.

## 0.2.2

- Don’t destroy server again on error during destroy.

## 0.2.1

- Don’t show `unknownType` error on server actions without processor.
- Better action and meta view in `human` log.

## 0.2 “Neuromancer”

- Use Logux Protocol 2.
- Use Logux Core 0.2 and Logux Sync 0.2.
- Rename `Client#id` to `Client#userId`.
- Remove `BaseServer#once` method.
- Check action’s node ID to have user ID.
- Use `uws` instead of `ws` (by Anton Savoskin).
- Use Nano ID for node ID.
- Remove deprecated `upgradeReq` from `Client#remoteAddess`.
- Use Chalk 2.0.
- Add `BaseServer#type` method.
- Add `BaseServer#channel` method.
- Add `BaseServer#undo` method.
- Add `BaseServer#sendAction` method.
- Take options from CLI and environment variables (by Pavel Kovalyov).
- Add production non-secure protocol warning (by Hanna Stoliar).
- Add Bunyan log format support (by Anton Artamonov and Mateusz Derks).
- Add `error` event.
- Set `meta.server`, `meta.status` and `meta.subprotocol`.
- Add `debug` message support (by Roman Fursov).
- Add `BaseServer#nodeId` shortcut.
- Add node ID conflict fixing.
- Export `ALLOWED_META`.
- Better start error description (by Grigory Moroz).
- Show Client ID in log for non-authenticated users.
- Fix docs (by Grigoriy Beziuk, Nick Mitin and Konstantin Krivlenia).
- Always use English for `--help` message.
- Add security note for server output in development mode.

## 0.1.1

- Fix custom HTTP server support.

## 0.1 “Wintermute”

- Initial release.
