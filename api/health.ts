import type { ApiRequest, ApiResponse } from './_lib/mediaApi.ts';
import { handleHealth } from './_lib/mediaApi.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleHealth(req, res);
}
