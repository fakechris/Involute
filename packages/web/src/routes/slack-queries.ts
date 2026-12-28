import { gql } from '@apollo/client';

export interface SlackTeamRef {
  id: string;
  key: string;
  name: string;
  visibility: 'PUBLIC' | 'PRIVATE';
}

export interface SlackInstallationInfo {
  id: string;
  slackTeamId: string;
  slackTeamName: string;
  botUserId: string | null;
  scopes: string[];
  status: string;
  lastError: string | null;
  routeCount: number;
  userLinkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SlackChannelRouteInfo {
  id: string;
  installationId: string;
  slackTeamName: string;
  teamId: string;
  teamKey: string;
  teamName: string;
  teamVisibility: 'PUBLIC' | 'PRIVATE';
  projectId: string | null;
  channelId: string;
  channelName: string;
  eventTypes: string[];
  filterQuery: string | null;
  allowPrivateSummary: boolean;
  enabled: boolean;
}

export interface SlackUserLinkInfo {
  id: string;
  installationId: string;
  slackTeamId: string;
  slackTeamName: string;
  slackUserId: string;
  createdAt: string;
}

export interface SlackSetup {
  configured: boolean;
  secretKeyConfigured: boolean;
  canInstallWorkspace: boolean;
  eventsUrl: string;
  interactionsUrl: string;
  commandsUrl: string;
  callbackUrl: string;
  installations: SlackInstallationInfo[];
  routes: SlackChannelRouteInfo[];
  myLinks: SlackUserLinkInfo[];
  manageableTeams: SlackTeamRef[];
}

export const SLACK_SETUP_QUERY = gql`
  query SlackSetup {
    slackSetup {
      configured
      secretKeyConfigured
      canInstallWorkspace
      eventsUrl
      interactionsUrl
      commandsUrl
      callbackUrl
      installations {
        id
        slackTeamId
        slackTeamName
        botUserId
        scopes
        status
        lastError
        routeCount
        userLinkCount
        createdAt
        updatedAt
      }
      routes {
        id
        installationId
        slackTeamName
        teamId
        teamKey
        teamName
        teamVisibility
        projectId
        channelId
        channelName
        eventTypes
        filterQuery
        allowPrivateSummary
        enabled
      }
      myLinks {
        id
        installationId
        slackTeamId
        slackTeamName
        slackUserId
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

export const SLACK_LINK_PREVIEW_QUERY = gql`
  query SlackLinkPreview($token: String!) {
    slackLinkPreview(token: $token) {
      slackTeamId
      slackTeamName
      slackUserId
    }
  }
`;

export const SLACK_INSTALL_START_MUTATION = gql`
  mutation SlackInstallStart {
    slackInstallStart {
      success
      message
      url
    }
  }
`;

export const SLACK_INSTALLATION_DISCONNECT_MUTATION = gql`
  mutation SlackInstallationDisconnect($id: String!) {
    slackInstallationDisconnect(id: $id) {
      success
      message
      installation {
        id
        status
      }
    }
  }
`;

export const SLACK_CHANNEL_ROUTE_UPSERT_MUTATION = gql`
  mutation SlackChannelRouteUpsert($input: SlackChannelRouteInput!) {
    slackChannelRouteUpsert(input: $input) {
      success
      message
      route {
        id
      }
    }
  }
`;

export const SLACK_CHANNEL_ROUTE_REMOVE_MUTATION = gql`
  mutation SlackChannelRouteRemove($id: String!) {
    slackChannelRouteRemove(id: $id) {
      success
      message
      removed
    }
  }
`;

export const SLACK_USER_LINK_CONFIRM_MUTATION = gql`
  mutation SlackUserLinkConfirm($token: String!) {
    slackUserLinkConfirm(token: $token) {
      success
      message
      link {
        id
        slackTeamId
        slackTeamName
        slackUserId
      }
    }
  }
`;

export const SLACK_USER_LINK_REMOVE_MUTATION = gql`
  mutation SlackUserLinkRemove($id: String!) {
    slackUserLinkRemove(id: $id) {
      success
      message
      removed
    }
  }
`;
