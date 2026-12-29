/**
 * The part of a generated `@ixo/impactxclient-sdk` message codec the signing
 * path uses: proto-JSON in (`fromJSON`), protobuf bytes out (`encode`).
 */
export interface ProtoCodec {
  fromJSON(object: unknown): unknown;
  encode(message: unknown): { finish(): Uint8Array };
}
