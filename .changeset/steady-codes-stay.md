---
"@dr_nikson/effect-grpc": patch
---

Send an executor call that has no `RequestMeta` instead of dying (#137)

The type of an executor method from `GrpcClientRuntime.makeExecutor` makes its `RequestMeta` argument optional, but a call without one died with `TypeError: Cannot read properties of undefined (reading 'headers')`. Such a call is now sent like one with an empty `RequestMeta`. Generated clients always pass a `RequestMeta`, so only code that calls `makeExecutor` directly was affected.
