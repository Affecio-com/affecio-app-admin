import {
  CreatePlatformEndpointCommand,
  GetEndpointAttributesCommand,
  PublishCommand,
  SetEndpointAttributesCommand,
  SNSClient,
} from "@aws-sdk/client-sns";

export type SnsPushPayload = {
  title: string;
  body: string;
  imageUrl?: string | null;
  notificationId: string;
};

function snsConfig() {
  return {
    region: process.env.AWS_REGION ?? "",
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
    platformArn: process.env.SNS_FCM_PLATFORM_ARN ?? "",
  };
}

export function isSnsConfigured(): boolean {
  const cfg = snsConfig();
  return Boolean(cfg.region && cfg.accessKeyId && cfg.secretAccessKey && cfg.platformArn);
}

let client: SNSClient | null = null;

function getSnsClient(): SNSClient {
  if (!client) {
    const cfg = snsConfig();
    client = new SNSClient({
      region: cfg.region,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return client;
}

function existingEndpointArnFromError(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/Endpoint (arn:aws:sns:[^\s]+) already exists/i);
  return match?.[1] ?? null;
}

async function enableEndpoint(endpointArn: string, token: string): Promise<void> {
  await getSnsClient().send(
    new SetEndpointAttributesCommand({
      EndpointArn: endpointArn,
      Attributes: {
        Token: token,
        Enabled: "true",
      },
    }),
  );
}

export async function ensurePlatformEndpoint(
  token: string,
  existingArn?: string | null,
): Promise<string> {
  const sns = getSnsClient();

  if (existingArn) {
    try {
      const attrs = await sns.send(new GetEndpointAttributesCommand({ EndpointArn: existingArn }));
      const enabled = attrs.Attributes?.Enabled === "true";
      const sameToken = attrs.Attributes?.Token === token;
      if (enabled && sameToken) return existingArn;
      await enableEndpoint(existingArn, token);
      return existingArn;
    } catch {
      // Recreate below if the cached ARN is gone or invalid.
    }
  }

  try {
    const created = await sns.send(
      new CreatePlatformEndpointCommand({
        PlatformApplicationArn: snsConfig().platformArn,
        Token: token,
      }),
    );
    if (!created.EndpointArn) {
      throw new Error("SNS did not return an endpoint ARN");
    }
    return created.EndpointArn;
  } catch (err) {
    const existing = existingEndpointArnFromError(err);
    if (!existing) throw err;
    await enableEndpoint(existing, token);
    return existing;
  }
}

function fcmData(payload: SnsPushPayload): Record<string, string> {
  const data: Record<string, string> = {
    type: "admin_broadcast",
    category: "admin_broadcast",
    notificationId: payload.notificationId,
  };
  if (payload.imageUrl) data.imageUrl = payload.imageUrl;
  return data;
}

export async function publishFcmV1(endpointArn: string, payload: SnsPushPayload): Promise<void> {
  const notification: { title: string; body: string; image?: string } = {
    title: payload.title,
    body: payload.body,
  };
  if (payload.imageUrl) notification.image = payload.imageUrl;

  const androidNotification: { image?: string } = {};
  if (payload.imageUrl) androidNotification.image = payload.imageUrl;

  const fcmV1Message = {
    message: {
      notification,
      android: {
        priority: "high",
        notification: androidNotification,
      },
      data: fcmData(payload),
    },
  };

  const message = {
    default: payload.body,
    GCM: JSON.stringify({ fcmV1Message }),
  };

  await getSnsClient().send(
    new PublishCommand({
      TargetArn: endpointArn,
      Message: JSON.stringify(message),
      MessageStructure: "json",
    }),
  );
}
