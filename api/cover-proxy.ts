import type { ApiRequest, ApiResponse } from './_lib/mediaApi.ts';
import { handleCoverProxy } from './_lib/mediaApi.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleCoverProxy(req, res);
}
