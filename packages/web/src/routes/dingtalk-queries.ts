import { gql } from '@apollo/client';

export interface DingTalkInstallationInfo {
  id: string;
  corpId: string;
  corpName: string;
  botName: string;
  dwsProfile: string | null;
  botOpenDingTalkId: string | null;
  mode: string;
  allowedChatIds: string[];
  status: string;
  lastHeartbeatAt: string | null;
  profileExpiresAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DingTalkChatRouteInfo {
  id: string;
  installationId: string;
  corpName: string;
  teamId: string;
  teamKey: string;
  teamName: string;
  teamIsPrivate: boolean;
  chatId: string;
  chatName: string;
  eventTypes: string[];
  allowPrivateSummary: boolean;
  enabled: boolean;
}

export interface DingTalkUserLinkInfo {
  id: string;
  installationId: string;
  corpId: string;
  corpName: string;
  openDingTalkId: string;
  createdAt: string;
}

export interface DingTalkSetup {
  receipts: Array<{ id: string; installationId: string; eventId: string; receivedAt: string; phase: string; identifiers: string[] }>;
  secretKeyConfigured: boolean;
  canManageApps: boolean;
  bridgeEventsUrl: string;
  installations: DingTalkInstallationInfo[];
  routes: DingTalkChatRouteInfo[];
  myLinks: DingTalkUserLinkInfo[];
  manageableTeams: Array<{ id: string; key: string; name: string; visibility: string }>;
}

export const DINGTALK_SETUP_QUERY = gql`
  query DingTalkSetup($receiptAfter: String) {
    dingTalkSetup(receiptAfter: $receiptAfter) {
      receipts { id installationId eventId receivedAt phase identifiers }
      secretKeyConfigured
      canManageApps
      bridgeEventsUrl
      installations {
        id
        corpId
        corpName
        botName
        dwsProfile
        botOpenDingTalkId
        mode
        allowedChatIds
        status
        lastHeartbeatAt
        profileExpiresAt
        lastError
        createdAt
        updatedAt
      }
      routes {
        id
        installationId
        corpName
        teamId
        teamKey
        teamName
        teamIsPrivate
        chatId
        chatName
        eventTypes
        allowPrivateSummary
        enabled
      }
      myLinks {
        id
        installationId
        corpId
        corpName
        openDingTalkId
        createdAt
      }
      manageableTeams {
        id
        key
        name
        visibility
      }
    }
  }
`;

export const DINGTALK_LINK_PREVIEW_QUERY = gql`
  query DingTalkLinkPreview($token: String!) {
    dingTalkLinkPreview(token: $token) {
      corpId
      corpName
      botName
      openDingTalkId
    }
  }
`;

export const DINGTALK_INSTALLATION_CONNECT_MUTATION = gql`
  mutation DingTalkInstallationConnect($input: DingTalkInstallationConnectInput!) {
    dingTalkInstallationConnect(input: $input) {
      success
      message
      bridgeSecret
      installation {
        id
        corpId
        corpName
        botName
        dwsProfile
        allowedChatIds
        status
      }
    }
  }
`;

export const DINGTALK_INSTALLATION_ROTATE_SECRET_MUTATION = gql`
  mutation DingTalkInstallationRotateSecret($id: String!) {
    dingTalkInstallationRotateSecret(id: $id) {
      success
      message
      bridgeSecret
      installation {
        id
        status
      }
    }
  }
`;

export const DINGTALK_INSTALLATION_DISCONNECT_MUTATION = gql`
  mutation DingTalkInstallationDisconnect($id: String!) {
    dingTalkInstallationDisconnect(id: $id) {
      success
      message
      installation {
        id
        status
      }
    }
  }
`;

export const DINGTALK_CHAT_ROUTE_UPSERT_MUTATION = gql`
  mutation DingTalkChatRouteUpsert($input: DingTalkChatRouteInput!) {
    dingTalkChatRouteUpsert(input: $input) {
      success
      message
      route {
        id
        chatId
        chatName
      }
    }
  }
`;

export const DINGTALK_CHAT_ROUTE_REMOVE_MUTATION = gql`
  mutation DingTalkChatRouteRemove($id: String!) {
    dingTalkChatRouteRemove(id: $id) {
      success
      message
    }
  }
`;

export const DINGTALK_USER_LINK_CONFIRM_MUTATION = gql`
  mutation DingTalkUserLinkConfirm($token: String!) {
    dingTalkUserLinkConfirm(token: $token) {
      success
      message
      link {
        id
        corpName
        openDingTalkId
      }
    }
  }
`;

export const DINGTALK_USER_LINK_REMOVE_MUTATION = gql`
  mutation DingTalkUserLinkRemove($id: String!) {
    dingTalkUserLinkRemove(id: $id) {
      success
      message
    }
  }
`;
