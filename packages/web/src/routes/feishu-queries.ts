import { gql } from '@apollo/client';

export interface FeishuInstallationInfo {
  id: string;
  appId: string;
  appName: string;
  domain: string;
  botOpenId: string | null;
  status: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeishuChatRouteInfo {
  id: string;
  installationId: string;
  appName: string;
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

export interface FeishuUserLinkInfo {
  id: string;
  installationId: string;
  feishuAppId: string;
  appName: string;
  feishuOpenId: string;
  createdAt: string;
}

export interface FeishuSetup {
  secretKeyConfigured: boolean;
  canManageApps: boolean;
  eventsWebhookUrl: string;
  cardsWebhookUrl: string;
  installations: FeishuInstallationInfo[];
  routes: FeishuChatRouteInfo[];
  myLinks: FeishuUserLinkInfo[];
  manageableTeams: Array<{ id: string; key: string; name: string; visibility: string }>;
}

export const FEISHU_SETUP_QUERY = gql`
  query FeishuSetup {
    feishuSetup {
      secretKeyConfigured
      canManageApps
      eventsWebhookUrl
      cardsWebhookUrl
      installations {
        id
        appId
        appName
        domain
        botOpenId
        status
        lastError
        createdAt
        updatedAt
      }
      routes {
        id
        installationId
        appName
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
        feishuAppId
        appName
        feishuOpenId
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

export const FEISHU_LINK_PREVIEW_QUERY = gql`
  query FeishuLinkPreview($token: String!) {
    feishuLinkPreview(token: $token) {
      feishuAppId
      appName
      feishuOpenId
    }
  }
`;

export const FEISHU_INSTALLATION_CONNECT_MUTATION = gql`
  mutation FeishuInstallationConnect($input: FeishuInstallationConnectInput!) {
    feishuInstallationConnect(input: $input) {
      success
      message
      installation {
        id
        appId
        appName
        domain
        status
      }
    }
  }
`;

export const FEISHU_INSTALLATION_DISCONNECT_MUTATION = gql`
  mutation FeishuInstallationDisconnect($id: String!) {
    feishuInstallationDisconnect(id: $id) {
      success
      message
      installation {
        id
        status
      }
    }
  }
`;

export const FEISHU_CHAT_ROUTE_UPSERT_MUTATION = gql`
  mutation FeishuChatRouteUpsert($input: FeishuChatRouteInput!) {
    feishuChatRouteUpsert(input: $input) {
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

export const FEISHU_CHAT_ROUTE_REMOVE_MUTATION = gql`
  mutation FeishuChatRouteRemove($id: String!) {
    feishuChatRouteRemove(id: $id) {
      success
      message
    }
  }
`;

export const FEISHU_USER_LINK_CONFIRM_MUTATION = gql`
  mutation FeishuUserLinkConfirm($token: String!) {
    feishuUserLinkConfirm(token: $token) {
      success
      message
      link {
        id
        appName
        feishuOpenId
      }
    }
  }
`;

export const FEISHU_USER_LINK_REMOVE_MUTATION = gql`
  mutation FeishuUserLinkRemove($id: String!) {
    feishuUserLinkRemove(id: $id) {
      success
      message
    }
  }
`;

export const FEISHU_REPLY_OPTIONS = gql`
  query FeishuReplyOptions($issueId: String!) {
    feishuReplyOptions(issueId: $issueId) {
      threads { id label version }
      receipts { id threadId status messageId updatedAt }
    }
  }
`;

export const FEISHU_THREAD_REPLY_MUTATION = gql`
  mutation FeishuThreadReply($input: FeishuThreadReplyInput!) {
    feishuThreadReply(input: $input) {
      success message receipt { id threadId status messageId updatedAt }
    }
  }
`;
