# VetTakip — Veteriner Kliniği Yönetim Sistemi

Microsoft SQL Server (T-SQL, tam 3NF), Node.js + Express (`mssql`) ve HTML5 / Bootstrap 5 / Vanilla JS ile geliştirilmiş Veteriner Kliniği Yönetim Sistemi.

## Klasör Yapısı

- `backend/` — Express REST API (`server.js`), yerel kurulum betiği (`database.sql`) ve bulut MSSQL kurulum betiği (`database_cloud.sql`).
- `frontend/` — Saf HTML5, CSS3, Bootstrap 5 ve Vanilla JS arayüzü (`index.html`, `app.js`, `styles.css`, `config.js`).
- `render.yaml` & `package.json` — Render üzerinde tek URL (Frontend + Backend birlikte) yayınlama yapılandırması.

## Bulut MSSQL + Render Kurulumu

1. **Bulut MSSQL Veritabanı Oluşturma:**
   - [MonsterASP.NET](https://www.monsterasp.net/) (ücretsiz MSSQL barındırma) veya [Azure for Students](https://azure.microsoft.com/free/students/) üzerinden bir MSSQL veritabanı oluşturun.
   - Sunucu adresi (`DB_SERVER`), veritabanı adı (`DB_DATABASE`), kullanıcı adı (`DB_USER`) ve şifreyi (`DB_PASSWORD`) not alın.
2. **SSMS ile Tabloları ve Örnek Verileri Kurma:**
   - SQL Server Management Studio (SSMS) ile bulut MSSQL sunucunuza bağlanın.
   - Oluşturduğunuz veritabanını seçin ve `backend/database_cloud.sql` dosyasını açıp **F5 (Execute)** ile çalıştırın.
   - `Database Diagrams` üzerinden 5 tablonun (`sahipler`, `hayvanlar`, `veterinerler`, `muayeneler`, `asilar`) PK/FK ve `ON DELETE CASCADE` ilişkilerini inceleyebilirsiniz.
3. **GitHub ve Render Yayını:**
   - Bu projeyi GitHub'a yükleyin (`.gitignore` yalnızca `VetTakip` dosyalarını gönderir).
   - [Render](https://render.com/) üzerinde **New + -> Web Service** ile GitHub reponuzu seçin (`Build Command: npm --prefix backend install`, `Start Command: node backend/server.js`).
   - **Environment Variables** bölümüne `DB_AUTH_TYPE=sql`, `DB_SERVER`, `DB_PORT=1433`, `DB_DATABASE`, `DB_USER`, `DB_PASSWORD`, `DB_ENCRYPT=true`, `DB_TRUST_SERVER_CERT=true` (Azure SQL için `false`) ekleyin.
   - Deploy tamamlandığında Render'ın verdiği tek URL üzerinden hem arayüz hem API otomatik olarak çalışır.

## Yerel Geliştirme (Windows LocalDB)

```powershell
# 1. Yerel veritabanını kurun
sqllocaldb start MSSQLLocalDB
sqlcmd -S "(localdb)\MSSQLLocalDB" -i "backend\database.sql" -b -f 65001

# 2. Backend + Frontend'i tek adresten başlatın
npm start
```

Tarayıcıda `http://localhost:3000` adresini açın.
