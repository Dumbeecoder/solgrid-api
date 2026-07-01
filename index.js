require('dotenv').config();
const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

// Routes
app.use('/api/nodes',    require('./routes/nodes'));
app.use('/api/stats',    require('./routes/stats'));
app.use('/api/payouts',  require('./routes/payouts'));
app.use('/api/referral', require('./routes/referral'));

app.get('/api/health', (req, res) => res.json({ ok: true, ts: Date.now() }));
app.get('/', (req, res) => res.json({ service: 'SolGrid API', version: '2.0.0' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`SolGrid API running on port ${PORT}`));
