import { handleServerless } from '../server.mjs';

export default async function handler(req, res) {
  await handleServerless(req, res);
}
