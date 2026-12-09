'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');

const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');

const rawAuthType = (process.env.DB_AUTH_TYPE || '').trim().toLowerCase();
const useWindowsAuth =
  process.platform === 'win32' &&
  (rawAuthType === 'windows' ||
    (process.env.DB_TRUSTED_CONNECTION || '').trim().toLowerCase() === 'true' ||
    (!rawAuthType && !process.env.DB_USER && !process.env.DB_CONNECTION_STRING));

// Windows Auth / LocalDB icin msnodesqlv8 surucusu, Bulut MSSQL / Linux / SQL Auth icin standart mssql (tedious)
const sql = useWindowsAuth ? require('mssql/msnodesqlv8') : require('mssql');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Render ve ters vekil sunucular arkasinda dogru IP / protokol algilama
app.set('trust proxy', 1);

/* ============================================================================
   CORS YAPILANDIRMASI
   ============================================================================ */
const rawCorsOrigin = (process.env.CORS_ORIGIN || '*').trim();
const allowedOrigins =
  rawCorsOrigin === '*'
    ? '*'
    : rawCorsOrigin
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins === '*' || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('CORS politikası tarafından engellendi.'));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '1mb' }));

/* ============================================================================
   VERITABANI BAGLANTI HAVUZU (MSSQL)
   ============================================================================ */
function parseEnvBool(value, defaultValue) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return defaultValue;
  }
  return String(value).trim().toLowerCase() === 'true';
}

function buildDbConfig() {
  if (process.env.DB_CONNECTION_STRING) {
    return process.env.DB_CONNECTION_STRING;
  }

  const database = process.env.DB_DATABASE || 'VetTakipDB';
  const server = process.env.DB_SERVER || '(localdb)\\MSSQLLocalDB';

  if (useWindowsAuth) {
    const driver = process.env.DB_ODBC_DRIVER || 'ODBC Driver 18 for SQL Server';
    const trustCert = parseEnvBool(process.env.DB_TRUST_SERVER_CERT, true) ? 'Yes' : 'No';
    return {
      connectionString: `Driver={${driver}};Server=${server};Database=${database};Trusted_Connection=Yes;TrustServerCertificate=${trustCert};`,
      pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
    };
  }

  const isAzureSql = server.toLowerCase().endsWith('.database.windows.net');
  const config = {
    server,
    database,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    connectionTimeout: 30000,
    requestTimeout: 30000,
    options: {
      encrypt: parseEnvBool(process.env.DB_ENCRYPT, true),
      trustServerCertificate: parseEnvBool(process.env.DB_TRUST_SERVER_CERT, !isAzureSql),
    },
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
  };

  if (process.env.DB_PORT) {
    config.port = Number(process.env.DB_PORT);
  }
  if (process.env.DB_INSTANCE) {
    config.options.instanceName = process.env.DB_INSTANCE;
  }

  return config;
}

let poolPromise = null;

async function getPool() {
  if (!poolPromise) {
    const dbConfig = buildDbConfig();
    poolPromise = new sql.ConnectionPool(dbConfig)
      .connect()
      .then((pool) => {
        pool.on('error', (poolErr) => {
          console.error('[DB] Havuz bağlantı hatası, sonraki istekte yeniden bağlanılacak:', poolErr.message);
          poolPromise = null;
        });
        console.log(
          `[DB] MSSQL bağlantısı başarılı (${useWindowsAuth ? 'Windows Auth' : 'SQL Auth'} -> ${
            process.env.DB_DATABASE || 'VetTakipDB'
          })`
        );
        return pool;
      })
      .catch((err) => {
        poolPromise = null;
        throw err;
      });
  }
  return poolPromise;
}

/* ============================================================================
   YARDIMCI FONKSIYONLAR
   ============================================================================ */
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parsePositiveInt(value, fieldName = 'id') {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new HttpError(400, `Geçersiz ${fieldName} değeri.`);
  }
  return num;
}

function cleanStr(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

function requireStr(value, fieldLabel) {
  const cleaned = cleanStr(value);
  if (!cleaned) {
    throw new HttpError(400, `${fieldLabel} alanı zorunludur.`);
  }
  return cleaned;
}

function optionalPositiveDecimal(value, fieldLabel) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (Number.isNaN(num) || num <= 0) {
    throw new HttpError(400, `${fieldLabel} pozitif bir sayı olmalıdır.`);
  }
  return num;
}

function nonNegativeDecimal(value, defaultValue = 0, fieldLabel = 'Ücret') {
  if (value === undefined || value === null || value === '') return defaultValue;
  const num = Number(value);
  if (Number.isNaN(num) || num < 0) {
    throw new HttpError(400, `${fieldLabel} 0 veya pozitif bir sayı olmalıdır.`);
  }
  return num;
}

function normalizeDateString(value, fieldLabel, required = false) {
  const cleaned = cleanStr(value);
  if (!cleaned) {
    if (required) throw new HttpError(400, `${fieldLabel} alanı zorunludur.`);
    return null;
  }
  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, `Geçersiz ${fieldLabel} formatı.`);
  }
  return cleaned;
}

function extractSqlErrorNumber(err) {
  if (typeof err?.number === 'number') return err.number;
  if (typeof err?.originalError?.info?.number === 'number') return err.originalError.info.number;
  if (typeof err?.originalError?.code === 'number') return err.originalError.code;
  return null;
}

async function deleteById(tableName, idColumn, idValue, entityLabel) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, idValue)
    .query(`
      SET NOCOUNT ON;
      IF NOT EXISTS (SELECT 1 FROM dbo.${tableName} WHERE ${idColumn} = @id)
      BEGIN
        SELECT 0 AS deleted;
        RETURN;
      END
      DELETE FROM dbo.${tableName} WHERE ${idColumn} = @id;
      SELECT 1 AS deleted;
    `);

  if (!result.recordset[0]?.deleted) {
    throw new HttpError(404, `${entityLabel} bulunamadı.`);
  }
}

/* ============================================================================
   SAGLIK KONTROL ENDPOINT'LERI
   ============================================================================ */
app.get('/api', (_req, res) => {
  res.json({
    uygulama: 'VetTakip API',
    durum: 'çalışıyor',
    surum: '1.0.0',
    endpointler: [
      '/api/health',
      '/api/sahipler',
      '/api/hayvanlar',
      '/api/veterinerler',
      '/api/muayeneler',
      '/api/asilar',
    ],
  });
});

app.get(
  '/api/health',
  asyncHandler(async (_req, res) => {
    const pool = await getPool();
    await pool.request().query('SELECT 1 AS ok');
    res.json({
      durum: 'ok',
      veritabani: process.env.DB_DATABASE || 'VetTakipDB',
      zaman: new Date().toISOString(),
    });
  })
);

/* ============================================================================
   1. SAHIPLER CRUD (/api/sahipler)
   ============================================================================ */
const SAHIP_SELECT = `
  SELECT
    sahip_id,
    ad,
    soyad,
    (ad + N' ' + soyad) AS ad_soyad,
    telefon,
    eposta,
    adres,
    kayit_tarihi
  FROM dbo.sahipler
`;

app.get(
  '/api/sahipler',
  asyncHandler(async (_req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`${SAHIP_SELECT} ORDER BY sahip_id DESC`);
    res.json(result.recordset);
  })
);

app.get(
  '/api/sahipler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'sahip_id');
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`${SAHIP_SELECT} WHERE sahip_id = @id`);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Sahip kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.post(
  '/api/sahipler',
  asyncHandler(async (req, res) => {
    const ad = requireStr(req.body.ad, 'Ad');
    const soyad = requireStr(req.body.soyad, 'Soyad');
    const telefon = requireStr(req.body.telefon, 'Telefon');
    const eposta = cleanStr(req.body.eposta);
    const adres = cleanStr(req.body.adres);

    const pool = await getPool();
    const insertResult = await pool
      .request()
      .input('ad', sql.NVarChar(50), ad)
      .input('soyad', sql.NVarChar(50), soyad)
      .input('telefon', sql.NVarChar(20), telefon)
      .input('eposta', sql.NVarChar(100), eposta)
      .input('adres', sql.NVarChar(250), adres)
      .query(`
        SET NOCOUNT ON;
        INSERT INTO dbo.sahipler (ad, soyad, telefon, eposta, adres)
        VALUES (@ad, @soyad, @telefon, @eposta, @adres);
        SELECT CAST(SCOPE_IDENTITY() AS INT) AS new_id;
      `);

    const newId = insertResult.recordset[0].new_id;
    const created = await pool
      .request()
      .input('id', sql.Int, newId)
      .query(`${SAHIP_SELECT} WHERE sahip_id = @id`);

    res.status(201).json(created.recordset[0]);
  })
);

app.put(
  '/api/sahipler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'sahip_id');
    const ad = requireStr(req.body.ad, 'Ad');
    const soyad = requireStr(req.body.soyad, 'Soyad');
    const telefon = requireStr(req.body.telefon, 'Telefon');
    const eposta = cleanStr(req.body.eposta);
    const adres = cleanStr(req.body.adres);

    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('ad', sql.NVarChar(50), ad)
      .input('soyad', sql.NVarChar(50), soyad)
      .input('telefon', sql.NVarChar(20), telefon)
      .input('eposta', sql.NVarChar(100), eposta)
      .input('adres', sql.NVarChar(250), adres)
      .query(`
        SET NOCOUNT ON;
        UPDATE dbo.sahipler
        SET ad = @ad,
            soyad = @soyad,
            telefon = @telefon,
            eposta = @eposta,
            adres = @adres
        WHERE sahip_id = @id;
        ${SAHIP_SELECT} WHERE sahip_id = @id;
      `);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Güncellenecek sahip kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.delete(
  '/api/sahipler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'sahip_id');
    await deleteById('sahipler', 'sahip_id', id, 'Sahip kaydı');
    res.json({ mesaj: 'Sahip ve ilişkili kayıtları başarıyla silindi.', sahip_id: id });
  })
);

/* ============================================================================
   2. HAYVANLAR CRUD (/api/hayvanlar - INNER JOIN sahipler)
   ============================================================================ */
const HAYVAN_JOIN_SELECT = `
  SELECT
    h.hayvan_id,
    h.sahip_id,
    h.ad,
    h.tur,
    h.irk,
    h.cinsiyet,
    h.dogum_tarihi,
    h.kilo,
    h.mikrocip_no,
    h.kayit_tarihi,
    s.ad AS sahip_ad,
    s.soyad AS sahip_soyad,
    (s.ad + N' ' + s.soyad) AS sahip_ad_soyad,
    s.telefon AS sahip_telefon,
    s.eposta AS sahip_eposta
  FROM dbo.hayvanlar h
  INNER JOIN dbo.sahipler s ON h.sahip_id = s.sahip_id
`;

const VALID_GENDERS = ['Erkek', 'Dişi', 'Bilinmiyor'];

function parseHayvanPayload(body) {
  const sahip_id = parsePositiveInt(body.sahip_id, 'sahip_id');
  const ad = requireStr(body.ad, 'Hayvan adı');
  const tur = requireStr(body.tur, 'Tür');
  const irk = cleanStr(body.irk);
  const cinsiyet = cleanStr(body.cinsiyet) || 'Bilinmiyor';
  if (!VALID_GENDERS.includes(cinsiyet)) {
    throw new HttpError(400, `Cinsiyet yalnızca şu değerlerden biri olabilir: ${VALID_GENDERS.join(', ')}`);
  }
  const dogum_tarihi = normalizeDateString(body.dogum_tarihi, 'Doğum tarihi', false);
  const kilo = optionalPositiveDecimal(body.kilo, 'Kilo');
  const mikrocip_no = cleanStr(body.mikrocip_no);

  return { sahip_id, ad, tur, irk, cinsiyet, dogum_tarihi, kilo, mikrocip_no };
}

app.get(
  '/api/hayvanlar',
  asyncHandler(async (_req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`${HAYVAN_JOIN_SELECT} ORDER BY h.hayvan_id DESC`);
    res.json(result.recordset);
  })
);

app.get(
  '/api/hayvanlar/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'hayvan_id');
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`${HAYVAN_JOIN_SELECT} WHERE h.hayvan_id = @id`);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Hayvan kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.post(
  '/api/hayvanlar',
  asyncHandler(async (req, res) => {
    const data = parseHayvanPayload(req.body);
    const pool = await getPool();

    const insertResult = await pool
      .request()
      .input('sahip_id', sql.Int, data.sahip_id)
      .input('ad', sql.NVarChar(50), data.ad)
      .input('tur', sql.NVarChar(50), data.tur)
      .input('irk', sql.NVarChar(60), data.irk)
      .input('cinsiyet', sql.NVarChar(15), data.cinsiyet)
      .input('dogum_tarihi', sql.NVarChar(30), data.dogum_tarihi)
      .input('kilo', sql.Decimal(5, 2), data.kilo)
      .input('mikrocip_no', sql.NVarChar(30), data.mikrocip_no)
      .query(`
        SET NOCOUNT ON;
        INSERT INTO dbo.hayvanlar (sahip_id, ad, tur, irk, cinsiyet, dogum_tarihi, kilo, mikrocip_no)
        VALUES (@sahip_id, @ad, @tur, @irk, @cinsiyet, TRY_CAST(@dogum_tarihi AS DATE), @kilo, @mikrocip_no);
        SELECT CAST(SCOPE_IDENTITY() AS INT) AS new_id;
      `);

    const newId = insertResult.recordset[0].new_id;
    const created = await pool
      .request()
      .input('id', sql.Int, newId)
      .query(`${HAYVAN_JOIN_SELECT} WHERE h.hayvan_id = @id`);

    res.status(201).json(created.recordset[0]);
  })
);

app.put(
  '/api/hayvanlar/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'hayvan_id');
    const data = parseHayvanPayload(req.body);
    const pool = await getPool();

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('sahip_id', sql.Int, data.sahip_id)
      .input('ad', sql.NVarChar(50), data.ad)
      .input('tur', sql.NVarChar(50), data.tur)
      .input('irk', sql.NVarChar(60), data.irk)
      .input('cinsiyet', sql.NVarChar(15), data.cinsiyet)
      .input('dogum_tarihi', sql.NVarChar(30), data.dogum_tarihi)
      .input('kilo', sql.Decimal(5, 2), data.kilo)
      .input('mikrocip_no', sql.NVarChar(30), data.mikrocip_no)
      .query(`
        SET NOCOUNT ON;
        UPDATE dbo.hayvanlar
        SET sahip_id = @sahip_id,
            ad = @ad,
            tur = @tur,
            irk = @irk,
            cinsiyet = @cinsiyet,
            dogum_tarihi = TRY_CAST(@dogum_tarihi AS DATE),
            kilo = @kilo,
            mikrocip_no = @mikrocip_no
        WHERE hayvan_id = @id;
        ${HAYVAN_JOIN_SELECT} WHERE h.hayvan_id = @id;
      `);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Güncellenecek hayvan kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.delete(
  '/api/hayvanlar/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'hayvan_id');
    await deleteById('hayvanlar', 'hayvan_id', id, 'Hayvan kaydı');
    res.json({ mesaj: 'Hayvan ve ilişkili kayıtları başarıyla silindi.', hayvan_id: id });
  })
);

/* ============================================================================
   3. VETERINERLER CRUD (/api/veterinerler)
   ============================================================================ */
const VETERINER_SELECT = `
  SELECT
    veteriner_id,
    ad,
    soyad,
    (ad + N' ' + soyad) AS ad_soyad,
    uzmanlik,
    telefon,
    eposta,
    diploma_no,
    ise_baslama_tarihi
  FROM dbo.veterinerler
`;

function parseVeterinerPayload(body) {
  const ad = requireStr(body.ad, 'Ad');
  const soyad = requireStr(body.soyad, 'Soyad');
  const uzmanlik = requireStr(body.uzmanlik, 'Uzmanlık');
  const telefon = requireStr(body.telefon, 'Telefon');
  const eposta = cleanStr(body.eposta);
  const diploma_no = cleanStr(body.diploma_no);
  const ise_baslama_tarihi = normalizeDateString(body.ise_baslama_tarihi, 'İşe başlama tarihi', false);

  return { ad, soyad, uzmanlik, telefon, eposta, diploma_no, ise_baslama_tarihi };
}

app.get(
  '/api/veterinerler',
  asyncHandler(async (_req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`${VETERINER_SELECT} ORDER BY veteriner_id DESC`);
    res.json(result.recordset);
  })
);

app.get(
  '/api/veterinerler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'veteriner_id');
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`${VETERINER_SELECT} WHERE veteriner_id = @id`);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Veteriner kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.post(
  '/api/veterinerler',
  asyncHandler(async (req, res) => {
    const data = parseVeterinerPayload(req.body);
    const pool = await getPool();

    const insertResult = await pool
      .request()
      .input('ad', sql.NVarChar(50), data.ad)
      .input('soyad', sql.NVarChar(50), data.soyad)
      .input('uzmanlik', sql.NVarChar(100), data.uzmanlik)
      .input('telefon', sql.NVarChar(20), data.telefon)
      .input('eposta', sql.NVarChar(100), data.eposta)
      .input('diploma_no', sql.NVarChar(30), data.diploma_no)
      .input('ise_baslama_tarihi', sql.NVarChar(30), data.ise_baslama_tarihi)
      .query(`
        SET NOCOUNT ON;
        INSERT INTO dbo.veterinerler (ad, soyad, uzmanlik, telefon, eposta, diploma_no, ise_baslama_tarihi)
        VALUES (
          @ad, @soyad, @uzmanlik, @telefon, @eposta, @diploma_no,
          COALESCE(TRY_CAST(@ise_baslama_tarihi AS DATE), CAST(SYSDATETIME() AS DATE))
        );
        SELECT CAST(SCOPE_IDENTITY() AS INT) AS new_id;
      `);

    const newId = insertResult.recordset[0].new_id;
    const created = await pool
      .request()
      .input('id', sql.Int, newId)
      .query(`${VETERINER_SELECT} WHERE veteriner_id = @id`);

    res.status(201).json(created.recordset[0]);
  })
);

app.put(
  '/api/veterinerler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'veteriner_id');
    const data = parseVeterinerPayload(req.body);
    const pool = await getPool();

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('ad', sql.NVarChar(50), data.ad)
      .input('soyad', sql.NVarChar(50), data.soyad)
      .input('uzmanlik', sql.NVarChar(100), data.uzmanlik)
      .input('telefon', sql.NVarChar(20), data.telefon)
      .input('eposta', sql.NVarChar(100), data.eposta)
      .input('diploma_no', sql.NVarChar(30), data.diploma_no)
      .input('ise_baslama_tarihi', sql.NVarChar(30), data.ise_baslama_tarihi)
      .query(`
        SET NOCOUNT ON;
        UPDATE dbo.veterinerler
        SET ad = @ad,
            soyad = @soyad,
            uzmanlik = @uzmanlik,
            telefon = @telefon,
            eposta = @eposta,
            diploma_no = @diploma_no,
            ise_baslama_tarihi = COALESCE(TRY_CAST(@ise_baslama_tarihi AS DATE), ise_baslama_tarihi)
        WHERE veteriner_id = @id;
        ${VETERINER_SELECT} WHERE veteriner_id = @id;
      `);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Güncellenecek veteriner kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.delete(
  '/api/veterinerler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'veteriner_id');
    await deleteById('veterinerler', 'veteriner_id', id, 'Veteriner kaydı');
    res.json({ mesaj: 'Veteriner ve ilişkili kayıtları başarıyla silindi.', veteriner_id: id });
  })
);

/* ============================================================================
   4. MUAYENELER CRUD (/api/muayeneler)
   ============================================================================ */
const MUAYENE_JOIN_SELECT = `
  SELECT
    m.muayene_id,
    m.hayvan_id,
    h.ad AS hayvan_ad,
    h.tur AS hayvan_tur,
    s.sahip_id,
    (s.ad + N' ' + s.soyad) AS sahip_ad_soyad,
    m.veteriner_id,
    (v.ad + N' ' + v.soyad) AS veteriner_ad_soyad,
    v.uzmanlik AS veteriner_uzmanlik,
    m.muayene_tarihi,
    m.sikayet,
    m.teshis,
    m.tedavi,
    m.ucret
  FROM dbo.muayeneler m
  INNER JOIN dbo.hayvanlar h ON m.hayvan_id = h.hayvan_id
  INNER JOIN dbo.sahipler s ON h.sahip_id = s.sahip_id
  INNER JOIN dbo.veterinerler v ON m.veteriner_id = v.veteriner_id
`;

function parseMuayenePayload(body) {
  const hayvan_id = parsePositiveInt(body.hayvan_id, 'hayvan_id');
  const veteriner_id = parsePositiveInt(body.veteriner_id, 'veteriner_id');
  const muayene_tarihi = normalizeDateString(body.muayene_tarihi, 'Muayene tarihi', false);
  const sikayet = requireStr(body.sikayet, 'Şikayet');
  const teshis = cleanStr(body.teshis);
  const tedavi = cleanStr(body.tedavi);
  const ucret = nonNegativeDecimal(body.ucret, 0, 'Ücret');

  return { hayvan_id, veteriner_id, muayene_tarihi, sikayet, teshis, tedavi, ucret };
}

app.get(
  '/api/muayeneler',
  asyncHandler(async (_req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`${MUAYENE_JOIN_SELECT} ORDER BY m.muayene_tarihi DESC, m.muayene_id DESC`);
    res.json(result.recordset);
  })
);

app.get(
  '/api/muayeneler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'muayene_id');
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`${MUAYENE_JOIN_SELECT} WHERE m.muayene_id = @id`);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Muayene kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.post(
  '/api/muayeneler',
  asyncHandler(async (req, res) => {
    const data = parseMuayenePayload(req.body);
    const pool = await getPool();

    const insertResult = await pool
      .request()
      .input('hayvan_id', sql.Int, data.hayvan_id)
      .input('veteriner_id', sql.Int, data.veteriner_id)
      .input('muayene_tarihi', sql.NVarChar(30), data.muayene_tarihi)
      .input('sikayet', sql.NVarChar(250), data.sikayet)
      .input('teshis', sql.NVarChar(250), data.teshis)
      .input('tedavi', sql.NVarChar(500), data.tedavi)
      .input('ucret', sql.Decimal(10, 2), data.ucret)
      .query(`
        SET NOCOUNT ON;
        INSERT INTO dbo.muayeneler (hayvan_id, veteriner_id, muayene_tarihi, sikayet, teshis, tedavi, ucret)
        VALUES (
          @hayvan_id,
          @veteriner_id,
          COALESCE(TRY_CAST(@muayene_tarihi AS DATETIME2(0)), SYSDATETIME()),
          @sikayet,
          @teshis,
          @tedavi,
          @ucret
        );
        SELECT CAST(SCOPE_IDENTITY() AS INT) AS new_id;
      `);

    const newId = insertResult.recordset[0].new_id;
    const created = await pool
      .request()
      .input('id', sql.Int, newId)
      .query(`${MUAYENE_JOIN_SELECT} WHERE m.muayene_id = @id`);

    res.status(201).json(created.recordset[0]);
  })
);

app.put(
  '/api/muayeneler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'muayene_id');
    const data = parseMuayenePayload(req.body);
    const pool = await getPool();

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('hayvan_id', sql.Int, data.hayvan_id)
      .input('veteriner_id', sql.Int, data.veteriner_id)
      .input('muayene_tarihi', sql.NVarChar(30), data.muayene_tarihi)
      .input('sikayet', sql.NVarChar(250), data.sikayet)
      .input('teshis', sql.NVarChar(250), data.teshis)
      .input('tedavi', sql.NVarChar(500), data.tedavi)
      .input('ucret', sql.Decimal(10, 2), data.ucret)
      .query(`
        SET NOCOUNT ON;
        UPDATE dbo.muayeneler
        SET hayvan_id = @hayvan_id,
            veteriner_id = @veteriner_id,
            muayene_tarihi = COALESCE(TRY_CAST(@muayene_tarihi AS DATETIME2(0)), muayene_tarihi),
            sikayet = @sikayet,
            teshis = @teshis,
            tedavi = @tedavi,
            ucret = @ucret
        WHERE muayene_id = @id;
        ${MUAYENE_JOIN_SELECT} WHERE m.muayene_id = @id;
      `);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Güncellenecek muayene kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.delete(
  '/api/muayeneler/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'muayene_id');
    await deleteById('muayeneler', 'muayene_id', id, 'Muayene kaydı');
    res.json({ mesaj: 'Muayene kaydı başarıyla silindi.', muayene_id: id });
  })
);

/* ============================================================================
   5. ASILAR CRUD (/api/asilar)
   ============================================================================ */
const ASI_JOIN_SELECT = `
  SELECT
    a.asi_id,
    a.hayvan_id,
    h.ad AS hayvan_ad,
    h.tur AS hayvan_tur,
    s.sahip_id,
    (s.ad + N' ' + s.soyad) AS sahip_ad_soyad,
    a.veteriner_id,
    (v.ad + N' ' + v.soyad) AS veteriner_ad_soyad,
    a.asi_adi,
    a.uygulama_tarihi,
    a.sonraki_asi_tarihi,
    a.doz,
    a.notlar
  FROM dbo.asilar a
  INNER JOIN dbo.hayvanlar h ON a.hayvan_id = h.hayvan_id
  INNER JOIN dbo.sahipler s ON h.sahip_id = s.sahip_id
  INNER JOIN dbo.veterinerler v ON a.veteriner_id = v.veteriner_id
`;

function parseAsiPayload(body) {
  const hayvan_id = parsePositiveInt(body.hayvan_id, 'hayvan_id');
  const veteriner_id = parsePositiveInt(body.veteriner_id, 'veteriner_id');
  const asi_adi = requireStr(body.asi_adi, 'Aşı adı');
  const uygulama_tarihi = normalizeDateString(body.uygulama_tarihi, 'Uygulama tarihi', false);
  const sonraki_asi_tarihi = normalizeDateString(body.sonraki_asi_tarihi, 'Sonraki aşı tarihi', false);
  const doz = cleanStr(body.doz);
  const notlar = cleanStr(body.notlar);

  return { hayvan_id, veteriner_id, asi_adi, uygulama_tarihi, sonraki_asi_tarihi, doz, notlar };
}

app.get(
  '/api/asilar',
  asyncHandler(async (_req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`${ASI_JOIN_SELECT} ORDER BY a.uygulama_tarihi DESC, a.asi_id DESC`);
    res.json(result.recordset);
  })
);

app.get(
  '/api/asilar/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'asi_id');
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`${ASI_JOIN_SELECT} WHERE a.asi_id = @id`);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Aşı kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.post(
  '/api/asilar',
  asyncHandler(async (req, res) => {
    const data = parseAsiPayload(req.body);
    const pool = await getPool();

    const insertResult = await pool
      .request()
      .input('hayvan_id', sql.Int, data.hayvan_id)
      .input('veteriner_id', sql.Int, data.veteriner_id)
      .input('asi_adi', sql.NVarChar(100), data.asi_adi)
      .input('uygulama_tarihi', sql.NVarChar(30), data.uygulama_tarihi)
      .input('sonraki_asi_tarihi', sql.NVarChar(30), data.sonraki_asi_tarihi)
      .input('doz', sql.NVarChar(30), data.doz)
      .input('notlar', sql.NVarChar(300), data.notlar)
      .query(`
        SET NOCOUNT ON;
        INSERT INTO dbo.asilar (hayvan_id, veteriner_id, asi_adi, uygulama_tarihi, sonraki_asi_tarihi, doz, notlar)
        VALUES (
          @hayvan_id,
          @veteriner_id,
          @asi_adi,
          COALESCE(TRY_CAST(@uygulama_tarihi AS DATE), CAST(SYSDATETIME() AS DATE)),
          TRY_CAST(@sonraki_asi_tarihi AS DATE),
          @doz,
          @notlar
        );
        SELECT CAST(SCOPE_IDENTITY() AS INT) AS new_id;
      `);

    const newId = insertResult.recordset[0].new_id;
    const created = await pool
      .request()
      .input('id', sql.Int, newId)
      .query(`${ASI_JOIN_SELECT} WHERE a.asi_id = @id`);

    res.status(201).json(created.recordset[0]);
  })
);

app.put(
  '/api/asilar/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'asi_id');
    const data = parseAsiPayload(req.body);
    const pool = await getPool();

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('hayvan_id', sql.Int, data.hayvan_id)
      .input('veteriner_id', sql.Int, data.veteriner_id)
      .input('asi_adi', sql.NVarChar(100), data.asi_adi)
      .input('uygulama_tarihi', sql.NVarChar(30), data.uygulama_tarihi)
      .input('sonraki_asi_tarihi', sql.NVarChar(30), data.sonraki_asi_tarihi)
      .input('doz', sql.NVarChar(30), data.doz)
      .input('notlar', sql.NVarChar(300), data.notlar)
      .query(`
        SET NOCOUNT ON;
        UPDATE dbo.asilar
        SET hayvan_id = @hayvan_id,
            veteriner_id = @veteriner_id,
            asi_adi = @asi_adi,
            uygulama_tarihi = COALESCE(TRY_CAST(@uygulama_tarihi AS DATE), uygulama_tarihi),
            sonraki_asi_tarihi = TRY_CAST(@sonraki_asi_tarihi AS DATE),
            doz = @doz,
            notlar = @notlar
        WHERE asi_id = @id;
        ${ASI_JOIN_SELECT} WHERE a.asi_id = @id;
      `);

    if (result.recordset.length === 0) {
      throw new HttpError(404, 'Güncellenecek aşı kaydı bulunamadı.');
    }
    res.json(result.recordset[0]);
  })
);

app.delete(
  '/api/asilar/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'asi_id');
    await deleteById('asilar', 'asi_id', id, 'Aşı kaydı');
    res.json({ mesaj: 'Aşı kaydı başarıyla silindi.', asi_id: id });
  })
);

/* ============================================================================
   FRONTEND STATIK DOSYALARI VE 404 / HATA YAKALAMA MIDDLEWARE
   ============================================================================ */
app.use('/api', (_req, res) => {
  res.status(404).json({ hata: 'İstenen API endpoint\'i bulunamadı.' });
});

app.use(express.static(FRONTEND_DIR));

app.get('*', (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ hata: err.message });
  }

  const sqlNumber = extractSqlErrorNumber(err);
  if (sqlNumber === 2627 || sqlNumber === 2601) {
    return res.status(409).json({
      hata: 'Bu benzersiz alan (e-posta, diploma no veya mikroçip no) başka bir kayıtta zaten mevcut.',
    });
  }
  if (sqlNumber === 547) {
    return res.status(400).json({
      hata: 'İlişkili kayıt bulunamadı veya veri kısıtlaması (Foreign Key / CHECK) ihlal edildi.',
    });
  }

  console.error('[HATA]', err);
  return res.status(500).json({
    hata: 'Sunucu veya veritabanı hatası oluştu.',
    detay: err.message,
  });
});

/* ============================================================================
   SUNUCUYU BASLAT
   ============================================================================ */
async function startServer() {
  try {
    await getPool();
  } catch (err) {
    console.warn('[UYARI] İlk veritabanı bağlantısı kurulamadı, isteklerde tekrar denenecek:', err.message);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[API] VetTakip sunucusu http://localhost:${PORT} adresinde çalışıyor.`);
  });
}

startServer();
