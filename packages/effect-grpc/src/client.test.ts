// packages/effect-grpc/src/client.test.ts
import { Effect, Layer, Option } from "effect";

import { Code } from "@connectrpc/connect";
import { EffectGrpcClient } from "@dr_nikson/effect-grpc";
import { describe, expect, it } from "@effect/vitest";

import {
  HelloWorldAPIClientTag,
  HelloWorldAPIConfigTag,
} from "./generated/com/example/v1/hello_world_api_effect.js";
import { HelloWorldAPI } from "./generated/com/example/v1/hello_world_api_pb.js";
import {
  clientConfig,
  connectErrorOf,
  greet,
  helloWorld,
  helloWorldServer,
} from "./testing/harness.js";

const faceTheError = (name: string) =>
  Effect.flatMap(HelloWorldAPIClientTag, (client) => client.faceTheError({ name }, {}));

describe("generated client calls", () => {
  it.live("answers a unary getGreeting call with the greeting for the name", () =>
    Effect.gen(function* () {
      expect((yield* greet("TestUser")).greeting).toBe("Hello, TestUser!");
    }).pipe(Effect.provide(helloWorld())),
  );

  it.live(
    "returns the greeting for an empty name when getGreeting gets an empty request (#28)",
    () =>
      Effect.gen(function* () {
        const client = yield* HelloWorldAPIClientTag;

        expect((yield* client.getGreeting({}, {})).greeting).toBe("Hello, !");
      }).pipe(Effect.provide(helloWorld())),
  );

  it.live("dies with the code and message of the GrpcException that the handler failed with", () =>
    Effect.gen(function* () {
      const refusal = yield* connectErrorOf(faceTheError("TestUser"));

      expect(Option.map(refusal, ({ code, rawMessage }) => ({ code, rawMessage }))).toEqual(
        Option.some({
          code: Code.FailedPrecondition,
          rawMessage: "Sorry TestUser, you must face the consequences!",
        }),
      );
    }).pipe(Effect.provide(helloWorld())),
  );
});

describe("GrpcClientRuntime.makeExecutor", () => {
  it.live("makes an executor whose call without meta gets the reply", () =>
    Effect.gen(function* () {
      const runtime = yield* EffectGrpcClient.GrpcClientRuntime;
      const config = yield* HelloWorldAPIConfigTag;
      const executor = yield* runtime.makeExecutor(HelloWorldAPI, ["getGreeting"], config);

      expect((yield* executor.getGreeting({ name: "Ada" })).greeting).toBe("Hello, Ada!");
    }).pipe(
      // The server enters the test's scope before the executor, so the scope stops it last.
      (test) =>
        Effect.flatMap(
          Layer.build(
            Layer.merge(
              clientConfig(HelloWorldAPIConfigTag),
              EffectGrpcClient.liveGrpcClientRuntimeLayer(),
            ).pipe(Layer.provide(helloWorldServer())),
          ),
          (context) => Effect.provide(test, context),
        ),
    ),
  );
});
