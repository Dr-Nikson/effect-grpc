// packages/effect-grpc/src/generated-api.test-d.ts
import { Effect } from "effect";
import { describe, test } from "vitest";

import { create } from "@bufbuild/protobuf";

import * as effectProto from "./generated/com/example/v1/hello_world_api_effect.js";
import { GetGreetingRequestSchema } from "./generated/com/example/v1/hello_world_api_pb.js";

interface AppContext {
  readonly userId: string;
}

interface OtherContext {
  readonly tenant: string;
}

interface AuthMeta {
  readonly token: string;
}

const appService: effectProto.HelloWorldAPIService<AppContext> = {
  getGreeting: (request, ctx) => Effect.succeed({ greeting: `${request.name} as ${ctx.userId}` }),
  faceTheError: (request, ctx) => Effect.succeed({ greeting: `${request.name} as ${ctx.userId}` }),
};

const AuthClientTag = effectProto.makeHelloWorldAPIClientTag<AuthMeta>("AuthMeta");

describe("the server code generated for HelloWorldAPI", () => {
  test("a service layer takes an implementation for its tag's Ctx, not for another Ctx", () => {
    const AppServiceTag = effectProto.makeHelloWorldAPIServiceTag<AppContext>("AppContext");
    const otherService: effectProto.HelloWorldAPIService<OtherContext> = {
      getGreeting: (request, ctx) =>
        Effect.succeed({ greeting: `${request.name} in ${ctx.tenant}` }),
      faceTheError: (request, ctx) =>
        Effect.succeed({ greeting: `${request.name} in ${ctx.tenant}` }),
    };

    effectProto.helloWorldAPIServiceLiveLayer(AppServiceTag, appService);
    // @ts-expect-error an implementation for OtherContext under a tag for AppContext
    effectProto.helloWorldAPIServiceLiveLayer(AppServiceTag, otherService);
  });

  test("a handler can be called with a decoded request, not with an init object", () => {
    appService.getGreeting(create(GetGreetingRequestSchema, { name: "Ada" }), { userId: "u1" });
    // @ts-expect-error an init object where the handler takes the decoded request
    appService.getGreeting({ name: "Ada" }, { userId: "u1" });
  });
});

describe("the client code generated for HelloWorldAPI", () => {
  test("a typed client can be called with its Meta, not without meta or with meta of another type", () => {
    Effect.gen(function* () {
      const client = yield* AuthClientTag;

      yield* client.getGreeting({ name: "Ada" }, { token: "t0k" });
      // @ts-expect-error a typed client's call without meta
      yield* client.getGreeting({ name: "Ada" });
      // @ts-expect-error meta of another type than the client's Meta
      yield* client.getGreeting({ name: "Ada" }, { token: 42 });
    });
  });

  test("a typed client layer takes a meta transform that returns RequestMeta, not one that returns anything else", () => {
    effectProto.helloWorldAPIClientLiveLayer(
      (meta: AuthMeta) => ({ headers: new Headers({ authorization: meta.token }) }),
      AuthClientTag,
    );
    // @ts-expect-error a meta transform that returns a string, not RequestMeta
    effectProto.helloWorldAPIClientLiveLayer((meta: AuthMeta) => meta.token, AuthClientTag);
  });
});
