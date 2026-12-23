# Çakışma vakaları

Laboratuvar düğmesi ölçümü o anki tarayıcıda yapar. Başka bir makinenin sonucu bu dosyada yoktur.

## Eşzamanlı yazma

Aynı metin iki kopyada farklı yerden değişir. Operasyonlar OT ile dönüştürülür. Vektör saati her kopyanın kendi sayacını tutar.

## Çevrimdışı kuyruk

Yerel operasyonlar kuyruğa alınır. Bağlantı dönünce karşı tarafın operasyonlarına göre dönüştürülür.

## Saat kayması

Duvar saatleri arasındaki fark 5 dakikayı aşarsa eşitleme durur.

## Paket kaybı

Düşen operasyon yeniden denenir. Metin kuyruk boşalınca kabul edilir.

## Diff

800 notta değişen bölgeler 64 karakterlik blokla taranır. İş `public/sync-worker.js` içinde yürür.
