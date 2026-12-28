require('dotenv').config();
const express = require('express');
const cors = require('cors');

const transcribeRouter  = require('./routes/transcribe');
const generateRouter    = require('./routes/generate');
const imagesRouter      = require('./routes/images');
const generationsRouter = require('./routes/generations');
const profilesRouter    = require('./routes/profiles');
const imageGenRouter    = require('./routes/imageGen');
const creditsRouter     = require('./routes/creditsRouter');
const adminRouter       = require('./routes/adminRouter');
const publishRouter     = require('./routes/publish');
const materialsRouter   = require('./routes/materials');
const piecesRouter      = require('./routes/pieces');
const styleRouter       = require('./routes/style');
const { ownerRouter: renderJobsRouter, workerRouter: renderWorkerRouter } = require('./routes/renders');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: function(origin, callback) {
    const allowed = [
      process.env.FRONTEND_URL,
      'http://localhost:5173',
      'http://localhost:3000',
    ].filter(Boolean);
    if (!origin || allowed.includes(origin)) callback(null, true);
    else callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

// 맥 작업기는 렌더 후 점검 때 화면표 그림(수백 KB)을 보내므로 그 경로만 넉넉히 받는다
const jsonSmall = express.json();
const jsonWorker = express.json({ limit: '6mb' });
app.use((req, res, next) => (req.path.startsWith('/api/render-worker/') ? jsonWorker : jsonSmall)(req, res, next));
app.use(express.urlencoded({ extended: true }));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/transcribe',  transcribeRouter);
app.use('/api/generate',    generateRouter);
app.use('/api/generate',    imagesRouter);
app.use('/api/generations', generationsRouter);
app.use('/api/profiles',    profilesRouter);
app.use('/api/imagegen',    imageGenRouter);
app.use('/api/credits',     creditsRouter);
app.use('/api/admin',       adminRouter);
app.use('/api/publish',     publishRouter);
app.use('/api/materials',   materialsRouter);
app.use('/api/pieces',      piecesRouter);
app.use('/api/style',       styleRouter);
app.use('/api/render-jobs', renderJobsRouter);
app.use('/api/render-worker', renderWorkerRouter);

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    error: err.message || '서버 오류가 발생했습니다.',
  });
});

app.listen(PORT, () => {
  console.log(`Voice Blog 서버 실행 중: http://localhost:${PORT}`);
});
