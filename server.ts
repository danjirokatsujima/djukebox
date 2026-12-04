import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  handleCoverArt,
  handleCoverProxy,
  handleHealth,
  handleLyrics,
} from './api/_lib/mediaApi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (req, res) => void handleHealth(req, res));
  app.get('/api/lyrics', (req, res) => void handleLyrics(req, res));
  app.get('/api/cover-art', (req, res) => void handleCoverArt(req, res));
  app.get('/api/cover-proxy', (req, res) => void handleCoverProxy(req, res));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const appOrigin = process.env.APP_URL?.replace(/\/+$/, '');
    const sendSpaHtml = (_req: express.Request, res: express.Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexFile)) {
        res.status(404).send('Build not found');
        return;
      }
      if (appOrigin && appOrigin !== 'https://djuke.ninjukustudio.com') {
        const html = fs
          .readFileSync(indexFile, 'utf8')
          .replaceAll('https://djuke.ninjukustudio.com', appOrigin);
        res.type('html').send(html);
        return;
      }
      res.sendFile(indexFile);
    };

    app.get('/', sendSpaHtml);
    app.use(express.static(distDir));
    app.get('*', sendSpaHtml);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Djukebox server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
