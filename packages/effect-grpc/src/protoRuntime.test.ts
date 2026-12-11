// packages/effect-grpc/src/protoRuntime.test.ts
import { Cause, Deferred, Duration, Effect, Exit, Fiber, Layer, Option } from "effect";

import { Code } from "@connectrpc/connect";
import { EffectGrpcServer, GrpcException } from "@dr_nikson/effect-grpc";
import { describe, expect, it } from "@effect/vitest";

import * as effectProto from "./generated/com/example/v1/hello_world_api_effect.js";
import { greeter, testServer } from "./testing/harness.js";
import { rawClient, send } from "./testing/rawHttp2.js";

interface Outcome {
  readonly outcome: string;
  readonly getGreeting: effectProto.HelloWorldAPIService["getGreeting"];
  readonly contextTransformer?: () => Effect.Effect<unknown, GrpcException.GrpcException>;
  readonly deadline?: Duration.Input;
  readonly code: Code;
  readonly message: string;
}

const serverFor = ({
  getGreeting,
  contextTransformer,
}: Pick<Outcome, "getGreeting" | "contextTransformer">) =>
  testServer(
    Effect.map(effectProto.HelloWorldAPIServiceTag, (service) =>
      (contextTransformer === undefined ?
        EffectGrpcServer.GrpcServerBuilder()
      : EffectGrpcServer.GrpcServerBuilder().withContextTransformer(contextTransformer)
      )
        .withService(service)
        .build(),
    ),
  ).pipe(
    Layer.provide(
      effectProto.helloWorldAPIServiceLiveLayer(effectProto.HelloWorldAPIServiceTag, {
        ...greeter,
        getGreeting,
      }),
    ),
  );

const codeName = (status: string) => Code[Number(status)] ?? status;

const sends = ({ code, message }: Outcome) => ({
  status: Option.some(Code[code]),
  message: Option.some(message),
});

/**
 * An Effect 4 cause is a flat list of reasons, with no sequential or parallel structure and no empty
 * node, so four rows send something else than they did on Effect 3:
 * - A deadline expiry sends Aborted "Request was canceled". It sent Internal, with the message
 *   "Unknown error; Request was canceled" five or six times in a row.
 * - A typed failure with a dying finalizer sends Internal "Internal server error; Internal server
 *   error". It sent Internal "typed failure; Internal server error". Effect 4 turns the typed
 *   failure into a defect once the finalizer dies, and the server never sends what a defect holds.
 * - Two typed failures in one cause send Internal "first; second". They sent Internal
 *   "first | second".
 * - A typed failure while concurrent work is interrupted sends its own status, NotFound "first". It
 *   sent Internal "first | Unknown error; Request was canceled".
 */
const outcomes: ReadonlyArray<Outcome> = [
  {
    outcome: "a typed failure",
    getGreeting: () =>
      Effect.fail(GrpcException.create(Code.FailedPrecondition, "Face the consequences!")),
    code: Code.FailedPrecondition,
    message: "Face the consequences!",
  },
  {
    outcome: "a defect",
    getGreeting: () => Effect.die(new Error("the handler died")),
    code: Code.Internal,
    message: "Internal server error",
  },
  {
    outcome: "a 50 ms deadline that expires while the handler runs",
    getGreeting: () => Effect.never,
    deadline: "50 millis",
    code: Code.Aborted,
    message: "Request was canceled",
  },
  {
    outcome: "a typed failure with a dying finalizer",
    getGreeting: () =>
      Effect.fail(GrpcException.create(Code.NotFound, "typed failure")).pipe(
        Effect.ensuring(Effect.die(new Error("the finalizer died"))),
      ),
    code: Code.Internal,
    message: "Internal server error; Internal server error",
  },
  {
    outcome: "a throw inside a context transformer",
    contextTransformer: () => {
      throw new Error("the context transformer threw");
    },
    getGreeting: () => Effect.succeed({}),
    code: Code.Internal,
    message: "Internal server error",
  },
  {
    outcome: "a typed failure inside a context transformer",
    contextTransformer: () => Effect.fail(GrpcException.create(Code.Unauthenticated, "no token")),
    getGreeting: () => Effect.succeed({}),
    code: Code.Unauthenticated,
    message: "no token",
  },
  {
    outcome: "a throw inside the handler body",
    getGreeting: () => {
      throw new Error("the handler threw");
    },
    code: Code.Internal,
    message: "Internal server error",
  },
  {
    outcome: "an interrupt inside the handler",
    getGreeting: () => Effect.interrupt,
    code: Code.Aborted,
    message: "Request was canceled",
  },
  {
    outcome: "two typed failures in one cause",
    getGreeting: () =>
      Effect.failCause(
        Cause.combine(
          Cause.fail(GrpcException.create(Code.NotFound, "first")),
          Cause.fail(GrpcException.create(Code.AlreadyExists, "second")),
        ),
      ),
    code: Code.Internal,
    message: "first; second",
  },
  {
    outcome: "a typed failure while concurrent work is interrupted",
    getGreeting: () =>
      Effect.all([Effect.fail(GrpcException.create(Code.NotFound, "first")), Effect.never], {
        concurrency: "unbounded",
      }).pipe(Effect.as({})),
    code: Code.NotFound,
    message: "first",
  },
  {
    outcome: "an empty cause",
    getGreeting: () => Effect.failCause(Cause.empty),
    code: Code.Unknown,
    message: "Unknown error",
  },
];

describe("what the server sends for each handler outcome", () => {
  outcomes.forEach((row) =>
    it.live(row.outcome, () =>
      Effect.gen(function* () {
        const reply = yield* send({ protocol: "grpc", deadline: row.deadline });

        expect({ status: Option.map(reply.status, codeName), message: reply.message }).toEqual(
          sends(row),
        );
      }).pipe(Effect.provide(rawClient.pipe(Layer.provide(serverFor(row))))),
    ),
  );
});

describe("a call that the client cancels", () => {
  it.live("interrupts the handler, and the connection serves the next call", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const exited = yield* Deferred.make<Exit.Exit<unknown, unknown>>();
      const server = serverFor({
        getGreeting: (request, ctx) =>
          request.name === "cancelled" ?
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onExit((exit) => Deferred.succeed(exited, exit)),
            )
          : greeter.getGreeting(request, ctx),
      });

      yield* Effect.gen(function* () {
        const call = yield* Effect.forkChild(send({ protocol: "grpc", name: "cancelled" }));
        yield* Deferred.await(started);
        yield* Fiber.interrupt(call);

        const handlerExit = yield* Deferred.await(exited).pipe(Effect.timeout("2 seconds"));
        expect(Exit.hasInterrupts(handlerExit), "the handler was interrupted").toBe(true);
        expect((yield* send({ protocol: "grpc", name: "Ada" })).greeting).toEqual(
          Option.some("Hello, Ada!"),
        );
      }).pipe(Effect.provide(rawClient.pipe(Layer.provide(server))));
    }),
  );
});
