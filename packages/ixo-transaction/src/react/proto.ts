import {
  DaoDaoExecuteValueSchema,
  DaoDaoInstantiateValueSchema,
  WASM_EXECUTE_TYPE_URL,
  WASM_INSTANTIATE_TYPE_URL,
  type DaoDaoExecuteValue,
  type DaoDaoInstantiateValue,
  type DaoDaoProposalAction,
} from '../daodao-schemas.js';
import { AUTHORIZATION_TYPE_URLS, type ITrxMsg } from '../schemas.js';
import type { ProtoCodec } from './codec-types.js';
import { CODEC_LOADERS } from './codecs.generated.js';

export type { ProtoCodec } from './codec-types.js';

/** Cosmos `EncodeObject` — the decoded, wallet-ready message. */
export interface EncodeObject {
  typeUrl: string;
  value: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isProtoCodec(value: unknown): value is ProtoCodec {
  return (
    isRecord(value) &&
    typeof value.fromJSON === 'function' &&
    typeof value.encode === 'function'
  );
}

function walk(root: unknown, segments: readonly string[]): unknown {
  let current: unknown = root;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const GRANT_ENTITY_ACCOUNT_AUTHZ =
  '/ixo.entity.v1beta1.MsgGrantEntityAccountAuthz';

/**
 * Encode an allowlisted authorization, given as structured proto-JSON, into
 * the proto-JSON of a `google.protobuf.Any` (`value` = the encoded message,
 * base64) with the SDK's codec for that authorization type.
 */
export async function encodeAuthorization(authorization: {
  typeUrl: string;
  value: unknown;
}): Promise<{ typeUrl: string; value: string }> {
  const allowed: readonly string[] = AUTHORIZATION_TYPE_URLS;
  if (!allowed.includes(authorization.typeUrl)) {
    throw new Error(`Authorization type not allowed: ${authorization.typeUrl}`);
  }
  const codec = await resolveProtoCodec(authorization.typeUrl);
  return {
    typeUrl: authorization.typeUrl,
    value: toBase64(codec.encode(codec.fromJSON(authorization.value)).finish()),
  };
}

/** Replace the grant's structured authorization with its encoded `Any`. */
async function withEncodedAuthorization(
  value: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const grant = value.grant;
  if (!isRecord(grant)) return value;
  const authorization = grant.authorization;
  if (!isRecord(authorization) || typeof authorization.typeUrl !== 'string') {
    return value;
  }
  return {
    ...value,
    grant: {
      ...grant,
      authorization: await encodeAuthorization({
        typeUrl: authorization.typeUrl,
        value: authorization.value,
      }),
    },
  };
}

const NAMESPACES: readonly string[] = ['ixo', 'cosmos', 'cosmwasm'];

export const CODEC_LOAD_ERROR_MESSAGE =
  'Signing could not start because part of the app failed to download. Nothing was signed or sent. Check your connection, reload the page and try again.';

/**
 * A codec module could not be loaded (e.g. its chunk failed to download).
 * Raised before anything reaches the wallet, so nothing was signed. Some
 * bundlers (Turbopack) remember a failed chunk until the page reloads, which
 * is why the message asks for a reload.
 */
export class CodecLoadError extends Error {
  readonly typeUrl: string;

  constructor(typeUrl: string, cause: unknown) {
    super(CODEC_LOAD_ERROR_MESSAGE, { cause });
    this.name = 'CodecLoadError';
    this.typeUrl = typeUrl;
  }
}

async function loadCodecModule<T>(
  typeUrl: string,
  load: () => Promise<T>,
): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    throw new CodecLoadError(typeUrl, cause);
  }
}

/**
 * Resolve the generated protobuf codec of a typeUrl.
 *
 * Every type this package can hand to a wallet (the catalog and the
 * allowlisted authorizations) is in `CODEC_LOADERS`, which loads only the
 * one SDK module that defines it, so a bundle that mounts the signing hook
 * carries no SDK code until a message is signed. Any other `ixo.*`,
 * `cosmos.*` or `cosmwasm.*` type is still resolved, by loading the SDK's
 * full namespaces and walking them — e.g. `/ixo.entity.v1beta1.MsgCreateEntity`
 * resolves to `ixo.entity.v1beta1.MsgCreateEntity`.
 */
export async function resolveProtoCodec(typeUrl: string): Promise<ProtoCodec> {
  const load = Object.hasOwn(CODEC_LOADERS, typeUrl)
    ? CODEC_LOADERS[typeUrl]
    : undefined;
  if (load !== undefined) return loadCodecModule(typeUrl, load);

  const [namespace, ...segments] = typeUrl.replace(/^\//, '').split('.');
  if (namespace === undefined || !NAMESPACES.includes(namespace)) {
    throw new Error(
      `Unsupported typeUrl namespace (expected ixo.*, cosmos.* or cosmwasm.*): ${typeUrl}`,
    );
  }
  const sdk = await loadCodecModule(
    typeUrl,
    () => import('@ixo/impactxclient-sdk'),
  );
  const roots: Readonly<Record<string, unknown>> = {
    ixo: sdk.ixo,
    cosmos: sdk.cosmos,
    cosmwasm: sdk.cosmwasm,
  };
  const current = walk(roots[namespace], segments);
  if (!isProtoCodec(current)) {
    throw new Error(`No fromJSON codec found for ${typeUrl}`);
  }
  return current;
}

/** Base64 of the UTF-8 JSON of a contract message: a CosmWasm `Binary`. */
function jsonBinary(json: unknown): string {
  return toBase64(new TextEncoder().encode(JSON.stringify(json)));
}

/**
 * The `dao_core` instantiate message as the contract reads it: each module's
 * message (shown decoded) as a `Binary`.
 */
function chainInstantiateMsg(msg: DaoDaoInstantiateValue['msg']): unknown {
  return {
    ...msg,
    proposal_modules_instantiate_info:
      msg.proposal_modules_instantiate_info.map((module) => {
        const { info } = module.msg.pre_propose_info.module_may_propose;
        return {
          ...module,
          msg: jsonBinary({
            ...module.msg,
            pre_propose_info: {
              module_may_propose: {
                info: { ...info, msg: jsonBinary(info.msg) },
              },
            },
          }),
        };
      }),
    voting_module_instantiate_info: {
      ...msg.voting_module_instantiate_info,
      msg: jsonBinary(msg.voting_module_instantiate_info.msg),
    },
  };
}

/** A proposal action as the contract reads it: `value` the encoded protobuf. */
async function chainProposalAction(
  action: DaoDaoProposalAction,
): Promise<unknown> {
  const message = {
    typeUrl: action.stargate.type_url,
    value: action.stargate.value,
  };
  const codec = await resolveProtoCodec(message.typeUrl);
  const { value } = await toEncodeObject(message);
  return {
    stargate: {
      type_url: message.typeUrl,
      value: toBase64(codec.encode(value).finish()),
    },
  };
}

/** The execute message as the contract reads it: proposal actions encoded. */
async function chainExecuteMsg(
  msg: DaoDaoExecuteValue['msg'],
): Promise<unknown> {
  if (!('propose' in msg)) return msg;
  const { propose } = msg;
  if ('msg' in propose) {
    const content = propose.msg.propose;
    return {
      propose: {
        msg: {
          propose: {
            ...content,
            msgs: await Promise.all(content.msgs.map(chainProposalAction)),
          },
        },
      },
    };
  }
  return {
    propose: {
      ...propose,
      msgs: await Promise.all(propose.msgs.map(chainProposalAction)),
    },
  };
}

/**
 * A DAO DAO message's proto-JSON value with its `msg` (shown decoded) as the
 * proto-JSON of the bytes field: base64 of the UTF-8 JSON the contract
 * reads, which `fromJSON` turns into those bytes. Throws on a value that is
 * not a DAO DAO shape.
 */
async function withWasmMsgBytes(
  message: ITrxMsg,
): Promise<Record<string, unknown>> {
  if (message.typeUrl === WASM_INSTANTIATE_TYPE_URL) {
    const value = DaoDaoInstantiateValueSchema.parse(message.value);
    return { ...value, msg: jsonBinary(chainInstantiateMsg(value.msg)) };
  }
  const value = DaoDaoExecuteValueSchema.parse(message.value);
  return { ...value, msg: jsonBinary(await chainExecuteMsg(value.msg)) };
}

async function encodableValue(
  message: ITrxMsg,
): Promise<Record<string, unknown>> {
  switch (message.typeUrl) {
    case GRANT_ENTITY_ACCOUNT_AUTHZ:
      return withEncodedAuthorization(message.value);
    case WASM_INSTANTIATE_TYPE_URL:
    case WASM_EXECUTE_TYPE_URL:
      return withWasmMsgBytes(message);
    default:
      return message.value;
  }
}

/**
 * Convert a proto-JSON `{ typeUrl, value }` produced by the oracle into a Cosmos
 * `EncodeObject` the wallet can sign. The SDK's generated `fromJSON` decodes the
 * lossy fields (`bytes` from base64, `Long`, `Timestamp`) into their real
 * runtime types so `transactSignX` encodes them correctly. A DAO DAO
 * message's `msg` becomes the UTF-8 JSON bytes the contract reads, its
 * nested module messages and proposal actions encoded first.
 */
export async function toEncodeObject(message: ITrxMsg): Promise<EncodeObject> {
  const codec = await resolveProtoCodec(message.typeUrl);
  return {
    typeUrl: message.typeUrl,
    value: codec.fromJSON(await encodableValue(message)),
  };
}
