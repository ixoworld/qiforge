/**
 * Plugin authoring surface. A plugin written against `@ixo/oracle-runtime`
 * that uses tools / sub-agents / middlewares / manifest / configSchema /
 * autoDetect / getSharedState / getDecisions compiles unchanged against this
 * module; the only Node-specific hook (`getNestModules`) is replaced by
 * `getRoutes`.
 */
export type { BundledSkills, PublicMcpReadTool } from '../mcp/types';
export { OraclePlugin } from './oracle-plugin';
export type {
  RequestAdmissionContext,
  RequestAdmissionResult,
  RequestDisposition,
} from './request-admission';
export type {
  ChannelFailureInfo,
  PluginEnv,
  PluginRoute,
  PluginRouteMethod,
} from './oracle-plugin';
export {
  MODEL_CALL_METADATA_KEY,
  MODEL_CALL_PURPOSES,
  modelCallOf,
  type ModelCallPayer,
  type ModelCallPurpose,
  type ModelCallRecord,
  type ModelCallReport,
  type TurnModelUsage,
} from '../llm/model-call';
export type {
  PlatformModelsPolicy,
  TurnGateContext,
  TurnGatePolicy,
  TurnGateResult,
  TurnRefusal,
  TurnRefusalAction,
  TurnRefusalBody,
  TurnRefusalDetails,
  TurnTrigger,
} from './turn-gate';
export {
  IDENTITY_CHECK_EVENT_STATUSES,
  MAX_CHANNEL_EVENT_TEXT,
  PERMISSION_EVENT_STATUSES,
  type ChannelEventResult,
  type IdentityCheckEventStatus,
  type IdentityCheckUpdatedEvent,
  type OracleChannelEvent,
  type PermissionAnsweredEvent,
  type PermissionEventStatus,
} from './channel-events';
/** The ad a channel turn's person tapped (`ctx.session.channel.entryPoint`); untrusted data. */
export type { ChannelEntryPoint } from '../channels/contract';
export { defineOraclePlugin } from './define-plugin';
export type { DefineOraclePluginInput } from './define-plugin';
export { tool } from './tool-helper';
export {
  MAX_STANDALONE_MESSAGE_CHARS,
  MAX_STANDALONE_MESSAGES,
  STANDALONE_MESSAGES_KEY,
  standaloneMessagesOf,
  withStandaloneMessages,
  type StandaloneMessagesResult,
} from '../delivery/standalone';
export {
  cardsPart,
  choicesPart,
  DEFAULT_MENU_LABEL,
  LINK_LABELS,
  linkButtonPart,
  renderOf,
  RICH_LIMITS,
  RICH_PARTS_KEY,
  richPartsOf,
  withRichParts,
  type ChoicesInput,
  type LinkButtonInput,
  type RichPartsResult,
} from '../delivery/rich';
export type {
  CardItem,
  RenderCapability,
  RichContent,
} from '../delivery/types';
export {
  ADMIN_TOOL_ACTION,
  ADMIN_TOOL_RESOURCE,
  adminToolCapability,
  adminToolResource,
  canAccessToolPlane,
  requireToolPlane,
  toolPlaneOf,
  toolPlaneRequirement,
} from './tool-plane';
export type { ToolHelperOptions } from './tool-helper';
export { UcanMintUnavailableError } from './ucan-errors';
export {
  USER_KV_MAX_ENTRIES_PER_NAMESPACE,
  USER_KV_MAX_TOTAL_BYTES,
  USER_KV_MAX_TOTAL_ENTRIES,
  USER_KV_MAX_VALUE_BYTES,
  UserKvLimitError,
} from '../core/user-kv';
export type { UserKvLimitKind } from '../core/user-kv';
export type {
  ActionCallEventPayload,
  AgentMiddleware,
  HostApp,
  HubActionStatusRead,
  AuthExcludedRoute,
  BillingDelegation,
  BrowserToolCallEventPayload,
  ChatOpenAIFields,
  CommerceContext,
  CommerceEngagement,
  CommerceEngagementStatus,
  CommerceGateFailure,
  CommerceGateFailureReason,
  CommerceInProgressEngagement,
  CommerceMode,
  CommercePaymentOutcome,
  Logger,
  ManifestExample,
  MatrixEvent,
  MergedConfig,
  MessageCacheInvalidationPayload,
  OwnerCallback,
  OwnerCallbackContext,
  OwnerCallbackResult,
  ModelRole,
  OracleConfig,
  OracleIdentity,
  OraclePromptConfig,
  PluginContext,
  PluginManifest,
  PluginSubAgent,
  PluginTool,
  ReadonlyState,
  ReasoningEventPayload,
  RenderComponentEventPayload,
  RoomStateSnapshot,
  RouterEventPayload,
  RuntimeContext,
  SecretIndex,
  SessionSurface,
  SharedAccessors,
  ToolCallEventPayload,
  ToolPlane,
  UcanDelegation,
  UcanMintOptions,
  UserContextData,
  UserKvSurface,
  UserKvWriteOptions,
} from './types';
export { defineDecision } from '@ixo/common/ai/decisions';
export type {
  DecisionAdapter,
  DecisionAnswer,
  DecisionDefinition,
  DecisionEvaluateOptions,
  DecisionEvaluation,
  DecisionProviderResult,
  DecisionQuestion,
  DecisionRegistration,
  DecisionRequest,
  DefineDecisionOptions,
} from '@ixo/common/ai/decisions';
