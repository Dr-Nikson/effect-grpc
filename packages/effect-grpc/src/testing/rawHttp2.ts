// packages/effect-grpc/src/testing/rawHttp2.ts
import { Cause, Context, Duration, Effect, Layer, Option, Queue, Schema, Stream } from "effect";
import http2 from "node:http2";

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";

import {
  GetGreetingRequestSchema,
  GetGreetingResponseSchema,
} from "../generated/com/example/v1/hello_world_api_pb.js";
import { TestServer } from "./harness.js";

export type Protocol = "grpc" | "grpc-web" | "connect";

export interface RawRequest {
  readonly protocol: Protocol;
  /** When omitted, the request carries the authority that Node takes from the session URL. */
  readonly authority?: string;
  readonly header?: ":authority" | "host" | undefined;
  readonly name?: string;
  /** Sent as the request's `grpc-timeout`. */
  readonly deadline?: Duration.Input | undefined;
}

export interface RawReply {
  readonly httpStatus: Option.Option<number>;
  /** The gRPC status code of a gRPC or gRPC-web reply, or the error code of a Connect reply. */
  readonly status: Option.Option<string>;
  /** The decoded grpc-message of a gRPC or gRPC-web reply, or the message of a Connect error. */
  readonly message: Option.Option<string>;
  readonly greeting: Option.Option<string>;
}

export class RawClient extends Context.Service<RawClient, http2.ClientHttp2Session>()(
  "@dr_nikson/effect-grpc/testing/RawClient",
) {}

export const rawClient: Layer.Layer<RawClient, never, TestServer> = Layer.effect(
  RawClient,
  Effect.flatMap(TestServer, ({ url }) =>
    Effect.acquireRelease(
      Effect.sync(() => http2.connect(url).on("error", () => {})),
      (session) => Effect.sync(() => session.destroy()),
    ),
  ),
);

const path = "/com.example.v1.HelloWorldAPI/GetGreeting";

const contentTypes: Record<Protocol, string> = {
  grpc: "application/grpc",
  "grpc-web": "application/grpc-web+proto",
  connect: "application/json",
};

const frame = (payload: Uint8Array): Buffer => {
  const prefix = Buffer.alloc(5);
  prefix.writeUInt32BE(payload.length, 1);
  return Buffer.concat([prefix, payload]);
};

const requestBody = (protocol: Protocol, name: string): Buffer =>
  protocol === "connect" ?
    Buffer.from(JSON.stringify({ name }))
  : frame(toBinary(GetGreetingRequestSchema, create(GetGreetingRequestSchema, { name })));

interface Response {
  readonly headers: http2.IncomingHttpHeaders & http2.IncomingHttpStatusHeader;
  readonly trailers: http2.IncomingHttpHeaders;
  readonly body: Buffer;
}

type Update = (response: Response) => Response;

const exchange = (stream: http2.ClientHttp2Stream, body: Buffer): Stream.Stream<Update, Error> =>
  Stream.callback<Update, Error>((queue) =>
    Effect.sync(() => {
      stream
        .on("response", (headers) =>
          Queue.offerUnsafe(queue, (response) => ({ ...response, headers })),
        )
        .on("trailers", (trailers) =>
          Queue.offerUnsafe(queue, (response) => ({ ...response, trailers })),
        )
        .on("data", (chunk: Buffer) =>
          Queue.offerUnsafe(queue, (response) => ({
            ...response,
            body: Buffer.concat([response.body, chunk]),
          })),
        )
        .on("error", (error) => Queue.failCauseUnsafe(queue, Cause.fail(error)))
        .on("close", () => Queue.endUnsafe(queue))
        .end(body);
    }),
  );

const ConnectBody = Schema.fromJsonString(
  Schema.Struct({
    greeting: Schema.optional(Schema.String),
    code: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
  }),
);

const connectReply = ({ headers, body }: Response) =>
  Schema.decodeUnknownEffect(ConnectBody)(body.toString("utf8")).pipe(
    Effect.map(({ greeting, code, message }) => ({
      httpStatus: Option.fromNullishOr(headers[":status"]),
      status: Option.fromNullishOr(code),
      message: Option.fromNullishOr(message),
      greeting: Option.fromNullishOr(greeting),
    })),
  );

// The first frame of a gRPC or gRPC-web body is the message. A gRPC-web body ends with a second
// frame that carries the trailers, so the message is cut by its length prefix.
const grpcReply = ({ headers, trailers, body }: Response) =>
  Effect.sync(() => {
    const field = (name: string) =>
      Option.firstSomeOf([
        Option.fromNullishOr(headers[name]),
        Option.fromNullishOr(trailers[name]),
      ]).pipe(Option.map(String));

    return {
      httpStatus: Option.fromNullishOr(headers[":status"]),
      status: field("grpc-status"),
      message: Option.map(field("grpc-message"), decodeURIComponent),
      greeting: Option.liftPredicate(body, (bytes) => bytes.length >= 5 && bytes[0] === 0).pipe(
        Option.map(
          (bytes) =>
            fromBinary(GetGreetingResponseSchema, bytes.subarray(5, 5 + bytes.readUInt32BE(1)))
              .greeting,
        ),
      ),
    };
  });

export const send = ({
  protocol,
  authority,
  header = ":authority",
  name = "hostile",
  deadline,
}: RawRequest) =>
  Effect.gen(function* () {
    const session = yield* RawClient;
    // A call that times out or is interrupted before its reply ends resets its stream with CANCEL.
    // Node ignores close() on a stream that has already closed.
    const stream = yield* Effect.acquireRelease(
      Effect.sync(() =>
        session.request({
          ":method": "POST",
          ":path": path,
          ...(authority === undefined ? {} : { [header]: authority }),
          "content-type": contentTypes[protocol],
          ...(protocol === "grpc" ? { te: "trailers" } : {}),
          ...(deadline === undefined ? {} : { "grpc-timeout": `${Duration.toMillis(deadline)}m` }),
        }),
      ),
      (stream) => Effect.sync(() => stream.close(http2.constants.NGHTTP2_CANCEL)),
    );
    const response = yield* exchange(stream, requestBody(protocol, name)).pipe(
      Stream.runFold<Response, Update>(
        () => ({ headers: {}, trailers: {}, body: Buffer.alloc(0) }),
        (current, update) => update(current),
      ),
    );

    return yield* protocol === "connect" ? connectReply(response) : grpcReply(response);
  }).pipe(Effect.scoped, Effect.timeout("5 seconds"));
