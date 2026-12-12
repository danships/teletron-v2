import { z } from 'zod';

// Matches the adapter's fields selection, including an explicit public visibility flag.
export const youtubeResponseSchema = z.strictObject({
  items: z.tuple([
    z.strictObject({
      statistics: z.strictObject({
        hiddenSubscriberCount: z.literal(false),
        subscriberCount: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()),
      }),
    }),
  ]),
});
export type YoutubeResponse = z.infer<typeof youtubeResponseSchema>;
