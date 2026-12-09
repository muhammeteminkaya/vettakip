/* ==========================================================================
   VetTakip - Bulut MSSQL (Azure SQL / MonsterASP / Somee) Kurulum Betiği
   --------------------------------------------------------------------------
   Not: Bulut MSSQL sağlayıcılarında "USE master" ve "CREATE DATABASE" yetkisi
   bulunmadığı için bu betik doğrudan panelden oluşturduğunuz veritabanının
   içinde (SSMS'de ilgili veritabanını seçip F5 basarak) çalıştırılır.
   Normalizasyon: Tam 3NF uyumlu
   ========================================================================== */

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* Varsa eski tabloları Foreign Key sırasına göre güvenli şekilde temizle */
DROP TABLE IF EXISTS dbo.asilar;
DROP TABLE IF EXISTS dbo.muayeneler;
DROP TABLE IF EXISTS dbo.hayvanlar;
DROP TABLE IF EXISTS dbo.veterinerler;
DROP TABLE IF EXISTS dbo.sahipler;
GO

/* ==========================================================================
   1. SAHIPLER TABLOSU
   ========================================================================== */
CREATE TABLE dbo.sahipler (
    sahip_id     INT            IDENTITY(1,1) NOT NULL CONSTRAINT PK_Sahipler PRIMARY KEY,
    ad           NVARCHAR(50)   NOT NULL,
    soyad        NVARCHAR(50)   NOT NULL,
    telefon      NVARCHAR(20)   NOT NULL,
    eposta       NVARCHAR(100)  NULL,
    adres        NVARCHAR(250)  NULL,
    kayit_tarihi DATETIME2(0)   NOT NULL CONSTRAINT DF_Sahipler_KayitTarihi DEFAULT SYSDATETIME()
);
GO

CREATE UNIQUE INDEX UX_Sahipler_Eposta
    ON dbo.sahipler (eposta)
    WHERE eposta IS NOT NULL;
GO

/* ==========================================================================
   2. VETERINERLER TABLOSU
   ========================================================================== */
CREATE TABLE dbo.veterinerler (
    veteriner_id       INT           IDENTITY(1,1) NOT NULL CONSTRAINT PK_Veterinerler PRIMARY KEY,
    ad                 NVARCHAR(50)  NOT NULL,
    soyad              NVARCHAR(50)  NOT NULL,
    uzmanlik           NVARCHAR(100) NOT NULL,
    telefon            NVARCHAR(20)  NOT NULL,
    eposta             NVARCHAR(100) NULL,
    diploma_no         NVARCHAR(30)  NULL,
    ise_baslama_tarihi DATE          NOT NULL CONSTRAINT DF_Veterinerler_IseBaslama DEFAULT CAST(SYSDATETIME() AS DATE)
);
GO

CREATE UNIQUE INDEX UX_Veterinerler_DiplomaNo
    ON dbo.veterinerler (diploma_no)
    WHERE diploma_no IS NOT NULL;
GO

/* ==========================================================================
   3. HAYVANLAR TABLOSU (sahipler -> hayvanlar: 1-N, ON DELETE CASCADE)
   ========================================================================== */
CREATE TABLE dbo.hayvanlar (
    hayvan_id    INT           IDENTITY(1,1) NOT NULL CONSTRAINT PK_Hayvanlar PRIMARY KEY,
    sahip_id     INT           NOT NULL,
    ad           NVARCHAR(50)  NOT NULL,
    tur          NVARCHAR(50)  NOT NULL,
    irk          NVARCHAR(60)  NULL,
    cinsiyet     NVARCHAR(15)  NOT NULL
        CONSTRAINT DF_Hayvanlar_Cinsiyet DEFAULT N'Bilinmiyor'
        CONSTRAINT CK_Hayvanlar_Cinsiyet CHECK (cinsiyet IN (N'Erkek', N'Dişi', N'Bilinmiyor')),
    dogum_tarihi DATE          NULL,
    kilo         DECIMAL(5,2)  NULL CONSTRAINT CK_Hayvanlar_Kilo CHECK (kilo > 0),
    mikrocip_no  NVARCHAR(30)  NULL,
    kayit_tarihi DATETIME2(0)  NOT NULL CONSTRAINT DF_Hayvanlar_KayitTarihi DEFAULT SYSDATETIME(),
    CONSTRAINT FK_Hayvanlar_Sahipler
        FOREIGN KEY (sahip_id)
        REFERENCES dbo.sahipler (sahip_id)
        ON DELETE CASCADE
);
GO

CREATE UNIQUE INDEX UX_Hayvanlar_MikrocipNo
    ON dbo.hayvanlar (mikrocip_no)
    WHERE mikrocip_no IS NOT NULL;
GO

/* ==========================================================================
   4. MUAYENELER TABLOSU (hayvanlar & veterinerler -> muayeneler: ON DELETE CASCADE)
   ========================================================================== */
CREATE TABLE dbo.muayeneler (
    muayene_id     INT            IDENTITY(1,1) NOT NULL CONSTRAINT PK_Muayeneler PRIMARY KEY,
    hayvan_id      INT            NOT NULL,
    veteriner_id   INT            NOT NULL,
    muayene_tarihi DATETIME2(0)   NOT NULL CONSTRAINT DF_Muayeneler_Tarih DEFAULT SYSDATETIME(),
    sikayet        NVARCHAR(250)  NOT NULL,
    teshis         NVARCHAR(250)  NULL,
    tedavi         NVARCHAR(500)  NULL,
    ucret          DECIMAL(10,2)  NOT NULL
        CONSTRAINT DF_Muayeneler_Ucret DEFAULT 0
        CONSTRAINT CK_Muayeneler_Ucret CHECK (ucret >= 0),
    CONSTRAINT FK_Muayeneler_Hayvanlar
        FOREIGN KEY (hayvan_id)
        REFERENCES dbo.hayvanlar (hayvan_id)
        ON DELETE CASCADE,
    CONSTRAINT FK_Muayeneler_Veterinerler
        FOREIGN KEY (veteriner_id)
        REFERENCES dbo.veterinerler (veteriner_id)
        ON DELETE CASCADE
);
GO

/* ==========================================================================
   5. ASILAR TABLOSU (hayvanlar & veterinerler -> asilar: ON DELETE CASCADE)
   ========================================================================== */
CREATE TABLE dbo.asilar (
    asi_id             INT           IDENTITY(1,1) NOT NULL CONSTRAINT PK_Asilar PRIMARY KEY,
    hayvan_id          INT           NOT NULL,
    veteriner_id       INT           NOT NULL,
    asi_adi            NVARCHAR(100) NOT NULL,
    uygulama_tarihi    DATE          NOT NULL CONSTRAINT DF_Asilar_UygulamaTarihi DEFAULT CAST(SYSDATETIME() AS DATE),
    sonraki_asi_tarihi DATE          NULL,
    doz                NVARCHAR(30)  NULL,
    notlar             NVARCHAR(300) NULL,
    CONSTRAINT FK_Asilar_Hayvanlar
        FOREIGN KEY (hayvan_id)
        REFERENCES dbo.hayvanlar (hayvan_id)
        ON DELETE CASCADE,
    CONSTRAINT FK_Asilar_Veterinerler
        FOREIGN KEY (veteriner_id)
        REFERENCES dbo.veterinerler (veteriner_id)
        ON DELETE CASCADE
);
GO

/* ==========================================================================
   ORNEK TURKCE VERILER (Her tabloya 4 kayit)
   ========================================================================== */

INSERT INTO dbo.sahipler (ad, soyad, telefon, eposta, adres)
VALUES
    (N'Ahmet',   N'Yılmaz',   N'0532 411 22 33', N'ahmet.yilmaz@example.com',   N'Kadıköy, İstanbul'),
    (N'Zeynep',  N'Kaya',     N'0543 522 33 44', N'zeynep.kaya@example.com',    N'Çankaya, Ankara'),
    (N'Mehmet',  N'Demir',    N'0555 633 44 55', N'mehmet.demir@example.com',   N'Karşıyaka, İzmir'),
    (N'Elif',    N'Çelik',    N'0505 744 55 66', N'elif.celik@example.com',     N'Nilüfer, Bursa');
GO

INSERT INTO dbo.veterinerler (ad, soyad, uzmanlik, telefon, eposta, diploma_no, ise_baslama_tarihi)
VALUES
    (N'Dr. Selin',  N'Arslan',   N'İç Hastalıkları',          N'0533 111 10 01', N'selin.arslan@vettakip.com',  N'VET-2018-0412', '2020-03-15'),
    (N'Dr. Burak',  N'Şahin',    N'Cerrahi ve Ortopedi',      N'0533 222 20 02', N'burak.sahin@vettakip.com',   N'VET-2016-0198', '2019-07-01'),
    (N'Dr. Ayşe',   N'Öztürk',   N'Aşı ve Koruyucu Hekimlik', N'0533 333 30 03', N'ayse.ozturk@vettakip.com',   N'VET-2020-0755', '2021-09-10'),
    (N'Dr. Emre',   N'Kılıç',    N'Egzotik Hayvanlar',        N'0533 444 40 04', N'emre.kilic@vettakip.com',    N'VET-2019-0520', '2022-01-20');
GO

INSERT INTO dbo.hayvanlar (sahip_id, ad, tur, irk, cinsiyet, dogum_tarihi, kilo, mikrocip_no)
VALUES
    (1, N'Pamuk',  N'Kedi',   N'Van Kedisi',        N'Dişi',  '2022-05-14',  4.20, N'TR-900118000100101'),
    (2, N'Karabaş',N'Köpek',  N'Golden Retriever',  N'Erkek', '2021-03-22', 29.50, N'TR-900118000100202'),
    (3, N'Duman',  N'Kedi',   N'British Shorthair', N'Erkek', '2023-08-09',  5.10, N'TR-900118000100303'),
    (4, N'Maviş',  N'Kuş',    N'Muhabbet Kuşu',     N'Dişi',  '2024-02-11',  0.04, N'TR-900118000100404');
GO

INSERT INTO dbo.muayeneler (hayvan_id, veteriner_id, muayene_tarihi, sikayet, teshis, tedavi, ucret)
VALUES
    (1, 1, '2026-10-12 10:30:00', N'İştahsızlık ve halsizlik',        N'Hafif üst solunum yolu enfeksiyonu', N'Antibiyotik şurup ve vitamin takviyesi', 850.00),
    (2, 2, '2026-10-18 14:15:00', N'Sağ arka ayakta topallama',       N'Yumuşak doku zorlanması',            N'Ağrı kesici ve 1 hafta istirahat',     1200.00),
    (3, 3, '2026-11-02 11:00:00', N'Rutin genel sağlık kontrolü',     N'Sağlıklı',                           N'İç-dış parazit uygulaması yapıldı',    600.00),
    (4, 4, '2026-11-15 16:45:00', N'Tüy dökülmesi ve kaşıntı',        N'Mevsimsel tüy değişimi ve stres',    N'Probiyotik damla ve banyo spreyi',     500.00);
GO

INSERT INTO dbo.asilar (hayvan_id, veteriner_id, asi_adi, uygulama_tarihi, sonraki_asi_tarihi, doz, notlar)
VALUES
    (1, 3, N'Karma Aşı (FVRCP)',     '2026-09-10', '2027-09-10', N'1 ml',   N'Yıllık tekrar dozu sorunsuz uygulandı.'),
    (2, 3, N'Kuduz Aşısı',           '2026-09-25', '2027-09-25', N'1 ml',   N'Mikroçip kontrolü ile birlikte kaydedildi.'),
    (3, 1, N'Lösemi Aşısı (FeLV)',   '2026-10-05', '2027-10-05', N'1 ml',   N'İlk 24 saat gözlem önerildi.'),
    (2, 3, N'Bronşin (Kennel Cough)','2026-11-20', '2027-05-20', N'0.5 ml', N'6 aylık koruma protokolü.');
GO
