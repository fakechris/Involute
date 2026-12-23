export interface WorkspaceMetadata {
  name: string;
  version: string;
}

export const workspaceMetadata: WorkspaceMetadata = {
  name: 'Involute',
  version: '0.0.0',
};

export const VIEWER_ASSERTION_HEADER = 'x-involute-viewer-assertion';

export type ViewerAssertionSubjectType = 'email' | 'id';

export interface ViewerAssertionClaims {
  exp: number;
  sub: string;
  subType: ViewerAssertionSubjectType;
}

export { isRenderableImageUrl, normalizeImageHostSuffixes, type RenderableImageOptions } from './image-url.js';

export {
  CODE_HOST_PROVIDERS,
  DEFAULT_GITHUB_HOST,
  REPOSITORY_PATH_PATTERN,
  commitUrl,
  commitUrlForPullRequestUrl,
  hostOfBaseUrl,
  isKnownCodeHostName,
  isValidRepositoryPath,
  mergeRequestUrl,
  normalizeCodeHostHost,
  normalizeCodeHostProvider,
  normalizeGitLabBaseUrl,
  parseCodeHostEvidenceUrl,
  parseRepositoryLocation,
  pipelineUrl,
  repositoryWebUrl,
  resolveCodeHostIdentity,
  type CodeHostEvidenceRef,
  type CodeHostEvidenceType,
  type CodeHostIdentity,
  type CodeHostProvider,
  type RepositoryLocation,
} from './code-host.js';

export {
  assertValidIql,
  describeIql,
  IQL_FIELDS,
  IqlParseError,
  parseIql,
  type IqlComparisonOp,
  type IqlField,
  type IqlQuery,
  type IqlTerm,
  IQL_ATTR_FIELD,
  IQL_SORT_VALUE,
  attrKey,
  isAttrField,
  readIqlSort,
} from './iql.js';

export {
  formatMessage,
  interpolate,
  isPluralForms,
  LOCALE_HEADER,
  pickPluralForm,
  placeholders,
  templatePlaceholders,
  type MessageTemplate,
  type MessageValues,
  type PluralForms,
} from './messages.js';
