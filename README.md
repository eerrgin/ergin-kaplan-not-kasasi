# Ergin Kaplan Not Kasası

Tek kişilik deneysel not kasası. Sıfırdan yazıldı. MIT.

Sahip: [eerrgin](https://github.com/eerrgin). Bu depoda başka katkı sahibi yoktur.

## Ne yapar

- Parola tarayıcıda PBKDF2-SHA-256, 600.000 tur, AES-256-GCM. Anahtar dışarı çıkmaz.
- Şifreli blob IndexedDB’de durur.
- Cihaz değişince parola ve tuz dosyası taşınır.
- Kısa notlarda OT ve vektör saati. Blok diff worker’da.
- Tek kullanıcı. 15 MB tavan.

Ayrıntı: [docs/conflict-cases.md](docs/conflict-cases.md).
