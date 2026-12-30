export type Hook = { id: string; type: string; category: string; secret: string | undefined };
export type WebhookEvent = {
  id: string;
  type: string;
  category: string;
  receivedAt: string;
  origin: string;
  value: number;
};
