import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { RequestEnvelopeSchema } from "../../src/gen/serverproto_pb";

test("RequestEnvelope round-trips through the binary codec", () => {
  const msg = create(RequestEnvelopeSchema, { rpcName: "player" });
  const back = fromBinary(RequestEnvelopeSchema, toBinary(RequestEnvelopeSchema, msg));
  expect(back.rpcName).toBe("player");
});
