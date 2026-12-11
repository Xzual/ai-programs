# Crypto AI ve Obsidian

Crypto AI terminali, Binance piyasa verilerini, Jev kararlarını ve demo portföyünü gösterir. Obsidian bölümü, seçtiğiniz yerel kasanın Markdown notlarını, Canvas dosyalarını, etiketlerini ve bağlantılarını aramanızı ve grafikte incelemenizi sağlar.

## Kurulum

Web uygulaması için Node.js 22.13 veya üzeri ve npm gerekir. Proje kökünde bağımlılıkları kurun ve `.env.example` dosyasını `.env` adıyla kopyalayın.

```sh
npm ci
```

`.env` içinde `OBSIDIAN_VAULT_PATH` değerini mevcut kasanızın mutlak yoluna ayarlayın. Yönetici girişi için `EDITH_OWNER_TOKEN` belirleyin. Gözlemciyi ayrı terminalde çalıştıracaksanız web uygulaması ile Python servisinin paylaşacağı `EDITH_CRYPTO_INTERNAL_TOKEN` değerini de belirleyin. Her biri için aşağıdaki komutla ayrı bir rastgele anahtar üretebilirsiniz.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Python gözlemcisi ve Jev demo portföyü için Python 3.12 sanal ortamını kurun.

**Linux ve macOS**

```sh
python3.12 -m venv crypto/.venv
crypto/.venv/bin/python -m pip install -r crypto/requirements.lock.txt
```

**Windows PowerShell**

```powershell
py -3.12 -m venv crypto/.venv
.\crypto\.venv\Scripts\python.exe -m pip install -r crypto/requirements.lock.txt
```

## Çalıştırma

`npm run dev` ile web uygulamasını başlatıp `http://127.0.0.1:3000` adresini açın. Obsidian sekmesi Python servisinden bağımsız çalışır. Kasa işlemleri için **Yönetici girişi** düğmesini kullanın.

Kripto terminalinde veri görmek için ayrı bir terminalde `npm run crypto:observer` çalıştırın. Python servisinin varsayılan adresi `http://127.0.0.1:5000` olur. Jev kararları için `JEV_API_KEY` gerekir. Demo portföyü 10.000 sanal krediyle başlar. Emirler yerel demo portföyüne kaydedilir. [Kripto servisinin ayarları](crypto/README.md)

## Derleme ve doğrulama

| Komut | İşlev |
| --- | --- |
| `npm run build` ve ardından `npm start` | Üretim arayüzünü ve Express API’yi derler ve çalıştırır. |
| `npm run lint` | TypeScript denetimini çalıştırır. |
| `npm test` | Geçici Obsidian kasasını ve kripto API testlerini çalıştırır. |
| `npm run test:crypto` | Python demo portföyünü ve Jev karar akışını test eder. |
| `npm run test:crypto-ui` | Kripto terminalini ve kesinti sonrası işlem takibini tarayıcıda test eder. Playwright Chromium için `npx playwright install chromium` kullanabilirsiniz. |
