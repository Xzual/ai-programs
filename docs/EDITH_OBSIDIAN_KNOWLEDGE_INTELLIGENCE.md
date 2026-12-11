# Obsidian kasası ve kripto notları

Mevcut bir Obsidian kasasının mutlak yolunu proje kökündeki `.env` dosyasında `OBSIDIAN_VAULT_PATH` ile belirtip uygulamayı yeniden başlatın. Önceden kaydedilmiş kasa seçimleri desteklenir. Kasa seçilmeden de kripto terminali kullanılabilir.

Obsidian ekranı Markdown notlarını, Canvas dosyalarını, ekleri, klasörleri, etiketleri ve notlar arasındaki bağlantıları gösterir. İndeksleme kasa içeriğini okur. Gizli klasörler ve sembolik bağlantılar kapsam dışındadır. Uygulama, kasayı ilk açışta indeksler, açıkken değişiklikleri izler ve yeniden başlatıldığında indeksi diskten yeniden oluşturur. Metin araması notların içeriğinde geçen sözcükleri bulur.

Jev demo terminalinde kripto kararlarının kasaya otomatik aktarımı kapalıdır. Kaydetmek istediğiniz kripto gözlemini yerel not API’sine gönderin. Öğrenme notları `Trading/Crypto Market Learning` klasörüne yazılır. [Kripto terminali](../crypto/README.md)

## Yerel API

| İşlem | Yöntem ve yol |
| --- | --- |
| Kasa ve indeks durumu | `GET /api/obsidian/status` |
| Not ve bağlantı grafiği | `GET /api/knowledge/graph` |
| Başlık, etiket, takma ad ve içerik araması | `GET /api/obsidian/search?query=BTC` |
| Yeniden indeksleme | `POST /api/knowledge/sync` |
| Kripto öğrenme veya üstveri notu ekleme | `POST /api/knowledge/write-note` |

Yeniden indeksleme ve not yazma işlemleri yerel uygulamanın sahip oturumu ve CSRF korumasını kullanır. Öğrenme notu yazma isteği için `type` alanına `crypto_learning`, `lesson` alanına not metnini gönderin. İsteğe bağlı `title`, `symbol` ve `observations` alanları desteklenir. Aynı başlığa yeni bir gözlem eklendiğinde önceki metin korunur.

Tek seferlik bir işlem günlüğü girdisi için `POST /api/edith/obsidian/agent-notes` isteğinde `kind: "trading"`, `title` ve `body` alanlarını gönderin. Kripto üstverisini ayrı bir dosyaya yazmak için `/api/knowledge/write-note` isteğinde `type: "crypto_metadata"`, `enabled: true`, `title`, `summary` ve isteğe bağlı `facts` alanları kullanılır.
