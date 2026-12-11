import { z } from 'zod';

// Open-Meteo includes metadata and a sampling interval alongside the requested fields.
export const openMeteoResponseSchema = z.object({
  error: z.literal(false).optional(),
  current: z.object({
    temperature_2m: z.number(),
    apparent_temperature: z.number(),
    weather_code: z.int().nonnegative(),
    time: z.int().min(-8_640_000_000_000).max(8_640_000_000_000),
  }),
});
export type OpenMeteoResponse = z.infer<typeof openMeteoResponseSchema>;
