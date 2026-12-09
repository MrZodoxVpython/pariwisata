// -----------------------------------------------------------------------------
// Bundled fallback translations for database content.
//
// Used when a row has no editor-written translation in its `i18n` column (see
// content-i18n.js). Keeping them in the repository means a fresh database is
// fully translated, and the admin panel can override any entry later without a
// code change.
//
// Keyed by: tours -> tour id, faqs -> English question text, articles -> slug,
// guides -> guide id, quiz -> question key.
// -----------------------------------------------------------------------------

// The bundled Chinese content dictionary is ~15 KB of source and is only needed
// when a visitor picks 中文, so it is loaded on demand (see LanguageTranslator)
// instead of being pulled into the initial bundle.
let ZH_CONTENT = null;

export function setZhContent(dictionary) {
  ZH_CONTENT = dictionary;
}

export { ZH_CONTENT };

export const ID_CONTENT = {
  tours: {
    egar: {
      name: 'Canyon Egar',
      short: 'Pengantar canyoning yang ramah dengan rappel, slide alami dan makan siang di hutan.',
      long: 'Egar adalah canyon pemula andalan kami: pengantar yang lembut dengan adrenalin secukupnya. Nikmati rappel pendek, slide alami yang seru dan banyak waktu untuk menikmati hutan.',
      level: 'Pemula',
      badge: 'Paling populer',
      bestFor: 'Pemula, pasangan & keluarga dengan remaja',
      meeting: 'Basecamp Egar, Gitgit, Sukasada, Buleleng',
      cancellation: 'Pembatalan gratis hingga 48 jam sebelum keberangkatan. Jika kami membatalkan karena cuaca atau debit air, Anda dapat menjadwalkan ulang atau menerima pengembalian dana penuh.',
      inclusions: [
        'Pemandu canyon lokal',
        'Harness, helm & wetsuit',
        'Pengarahan keselamatan',
        'Makan siang & air minum',
        'Foto & video yang diedit',
        'Antar-jemput dari Ubud',
      ],
      exclusions: ['Asuransi perjalanan', 'Pengeluaran pribadi', 'Antar-jemput di luar Ubud (biaya tambahan)'],
      requirements: ['Kebugaran dasar', 'Nyaman di air', 'Usia minimum 8 tahun', 'Berat maksimum 120 kg'],
      bring: ['Pakaian renang', 'Pakaian cepat kering', 'Sepatu air atau sepatu olahraga', 'Tabir surya', 'Handuk', 'Pakaian ganti'],
      itinerary: [
        { title: 'Antar-jemput dari Ubud', text: 'Bertemu pemandu dan berkendara ke basecamp Egar di Gitgit, Buleleng.' },
        { title: 'Pengarahan keselamatan & perlengkapan', text: 'Pasang harness, helm dan wetsuit Anda.' },
        { title: 'Masuk ke canyon', text: 'Rappel, slide alami dan renang singkat melewati hutan lebat.' },
        { title: 'Makan siang di hutan', text: 'Makan siang lokal segar dan waktu bersantai di tepi air.' },
        { title: 'Transfer kembali', text: 'Ganti pakaian, lihat foto dan kembali ke Ubud.' },
      ],
    },
    maboya: {
      name: 'Canyon Maboya',
      short: 'Pengalaman canyon yang indah dengan air terjun, kolam hutan dan banyak waktu untuk menikmati suasana.',
      long: 'Maboya adalah canyon bagi pelancong yang menginginkan pemandangan seindah adrenalinnya. Dinding hijau, air terjun tersembunyi dan kolam tenang menjadikannya pengantar yang indah ke canyon tersembunyi di Bali.',
      level: 'Pemula',
      badge: 'Pilihan panoramik',
      bestFor: 'Pecinta alam, pasangan & keluarga',
      meeting: 'Basecamp Maboya, Bali Utara',
      cancellation: 'Pembatalan gratis hingga 48 jam sebelum keberangkatan. Jika kami membatalkan karena cuaca atau debit air, Anda dapat menjadwalkan ulang atau menerima pengembalian dana penuh.',
      inclusions: [
        'Pemandu canyon lokal',
        'Harness, helm & wetsuit',
        'Pengarahan keselamatan',
        'Makan siang & air minum',
        'Foto & video yang diedit',
        'Antar-jemput dari Ubud',
      ],
      exclusions: ['Asuransi perjalanan', 'Pengeluaran pribadi', 'Antar-jemput di luar Ubud (biaya tambahan)'],
      requirements: ['Kebugaran dasar', 'Nyaman di air', 'Usia minimum 8 tahun', 'Berat maksimum 120 kg'],
      bring: ['Pakaian renang', 'Pakaian cepat kering', 'Sepatu air atau sepatu olahraga', 'Tabir surya', 'Handuk', 'Pakaian ganti'],
      itinerary: [
        { title: 'Antar-jemput dari Ubud', text: 'Bertemu pemandu dan berkendara ke basecamp Maboya.' },
        { title: 'Pengarahan keselamatan & perlengkapan', text: 'Pasang harness, helm dan wetsuit Anda.' },
        { title: 'Masuk ke canyon', text: 'Air terjun, kolam hutan dan slide alami.' },
        { title: 'Makan siang di hutan', text: 'Makan siang lokal segar di tepi air.' },
        { title: 'Transfer kembali', text: 'Ganti pakaian, lihat foto dan kembali ke Ubud.' },
      ],
    },
    samba: {
      name: 'Canyon Samba',
      short: 'Canyon sehari penuh yang lebih menantang dengan rappel lebih besar dan renang yang lebih aktif.',
      long: 'Samba adalah langkah selanjutnya: air lebih dalam, rappel lebih besar dan suasana yang lebih terpencil. Anda tidak perlu pengalaman canyoning teknis, tetapi sebaiknya Anda perenang yang nyaman dan tidak takut ketinggian.',
      level: 'Menengah',
      badge: 'Lebih menantang',
      bestFor: 'Perenang percaya diri & pencari tantangan',
      meeting: 'Basecamp Samba, Bali Utara',
      cancellation: 'Pembatalan gratis hingga 48 jam sebelum keberangkatan. Pembatalan karena cuaca dijadwalkan ulang atau dikembalikan dananya.',
      inclusions: [
        'Pemandu canyon lokal',
        'Perlengkapan canyoning lengkap',
        'Pengarahan keselamatan',
        'Makan siang & air minum',
        'Foto & video yang diedit',
        'Antar-jemput dari Ubud',
      ],
      exclusions: ['Asuransi perjalanan', 'Pengeluaran pribadi', 'Antar-jemput di luar Ubud (biaya tambahan)'],
      requirements: ['Kebugaran baik', 'Perenang percaya diri', 'Nyaman dengan ketinggian', 'Usia minimum 10 tahun', 'Berat maksimum 120 kg'],
      bring: ['Pakaian renang', 'Pakaian cepat kering', 'Sepatu air atau sepatu olahraga', 'Tabir surya', 'Handuk', 'Pakaian ganti'],
      itinerary: [
        { title: 'Antar-jemput dari Ubud', text: 'Berangkat pagi agar tiba di canyon sebelum hari memanas.' },
        { title: 'Pengarahan & latihan', text: 'Pemeriksaan perlengkapan, latihan tali dan pengarahan keselamatan.' },
        { title: 'Turun canyon penuh', text: 'Rappel lebih besar, renang aktif dan slide alami.' },
        { title: 'Makan siang di canyon', text: 'Makan siang bekal dan istirahat di tepi air.' },
        { title: 'Transfer kembali', text: 'Ganti pakaian, foto dan transfer kembali ke Ubud.' },
      ],
    },
    aling: {
      name: 'Canyon Aling',
      short: 'Turun teknis sehari penuh untuk perenang percaya diri dan petualang berpengalaman.',
      long: 'Aling adalah hari terberat kami. Nikmati rappel panjang, bagian seperti gua, lompatan lebih besar dan suasana yang benar-benar terpencil. Cocok untuk perenang percaya diri dengan pengalaman petualangan alam sebelumnya.',
      level: 'Menengah+',
      badge: 'Sehari penuh',
      bestFor: 'Petualang berpengalaman & grup privat',
      meeting: 'Trailhead Aling, Bali Utara',
      cancellation: 'Pembatalan gratis hingga 48 jam sebelum keberangkatan. Pembatalan karena cuaca dijadwalkan ulang atau dikembalikan dananya.',
      inclusions: [
        'Pemandu canyon lokal',
        'Perlengkapan canyoning teknis lengkap',
        'Pengarahan keselamatan',
        'Makan siang & air minum',
        'Foto & video yang diedit',
        'Antar-jemput dari Ubud',
      ],
      exclusions: ['Asuransi perjalanan', 'Pengeluaran pribadi', 'Antar-jemput di luar Ubud (biaya tambahan)'],
      requirements: ['Kebugaran kuat', 'Perenang percaya diri', 'Pernah petualangan alam sebelumnya', 'Nyaman dengan ketinggian', 'Usia minimum 12 tahun', 'Berat maksimum 120 kg'],
      bring: ['Pakaian renang', 'Pakaian cepat kering', 'Sepatu air atau sepatu olahraga', 'Tabir surya', 'Handuk', 'Pakaian ganti'],
      itinerary: [
        { title: 'Antar-jemput dari Ubud', text: 'Transfer pagi ke trailhead Aling.' },
        { title: 'Pemeriksaan perlengkapan & pengarahan', text: 'Pengarahan keselamatan rinci dan latihan tali.' },
        { title: 'Turun teknis', text: 'Rappel panjang, bagian gua dan lompatan lebih besar.' },
        { title: 'Makan siang & istirahat', text: 'Makan siang di tempat teduh dekat canyon.' },
        { title: 'Transfer kembali', text: 'Ganti pakaian, foto dan transfer kembali ke Ubud.' },
      ],
    },
  },
  faqs: {
    'Do I need canyoning experience to join?': {
      q: 'Apakah saya perlu pengalaman canyoning untuk ikut?',
      a: 'Tidak. Egar dan Maboya ramah pemula dan mencakup pengarahan keselamatan lengkap. Samba dan Aling lebih cocok untuk tamu dengan pengalaman aktivitas alam dan kemampuan berenang yang nyaman.',
    },
    'Is canyoning safe?': {
      q: 'Apakah canyoning aman?',
      a: 'Canyoning adalah aktivitas petualangan dengan risiko bawaan. Kami menggunakan perlengkapan yang diperiksa, pemandu lokal terlatih, pengarahan keselamatan dan pemeriksaan debit air. Kami menyesuaikan atau membatalkan rute bila kondisi tidak aman. Beri tahu kami kondisi medis yang relevan sebelum memesan.',
    },
    'Can I join if I cannot swim?': {
      q: 'Bisakah saya ikut jika tidak bisa berenang?',
      a: 'Egar dan Maboya bisa cocok untuk perenang yang belum percaya diri karena berenang bersifat opsional di rute tersebut. Samba dan Aling membutuhkan kemampuan berenang yang nyaman. Mohon beri tahu kami dengan jujur tentang kenyamanan Anda di air saat memesan.',
    },
    'What happens if it rains?': {
      q: 'Apa yang terjadi jika hujan?',
      a: 'Kami memantau cuaca dan debit air. Jika kondisi tidak aman, kami menjadwalkan ulang perjalanan Anda atau menawarkan pengembalian dana penuh. Hujan ringan saja tidak selalu membatalkan perjalanan; pemandu Anda yang mengambil keputusan akhir.',
    },
    'What is included in the price?': {
      q: 'Apa saja yang termasuk dalam harga?',
      a: 'Harga mencakup pemandu lokal, perlengkapan canyoning, pengarahan keselamatan, makan siang dan air minum. Sebagian besar tur mencakup foto yang diedit dan antar-jemput dari Ubud. Periksa setiap canyon untuk rincian fasilitasnya.',
    },
    'Do you offer hotel pickup?': {
      q: 'Apakah Anda menyediakan antar-jemput hotel?',
      a: 'Ya. Antar-jemput tersedia dari Ubud dan area tertentu di Bali Selatan. Antar-jemput di luar Ubud dapat dikenakan biaya tambahan. Konfirmasikan area Anda saat memesan dan kami akan mengirim waktu antar-jemput yang tepat.',
    },
    'What should I bring and wear?': {
      q: 'Apa yang harus saya bawa dan kenakan?',
      a: 'Bawa pakaian renang, pakaian cepat kering, sepatu air atau sepatu olahraga, tabir surya, handuk dan pakaian ganti. Kami menyediakan harness, helm dan wetsuit canyoning.',
    },
    'How do I confirm and pay?': {
      q: 'Bagaimana cara mengonfirmasi dan membayar?',
      a: 'Kirim permintaan pemesanan dengan tanggal dan jumlah peserta. Kami mengonfirmasi ketersediaan dalam 15 menit pada jam kerja. Anda kemudian dapat mengunci tanggal dengan deposit 25% atau membayar penuh dengan kartu, transfer bank atau QRIS. Harga dalam IDR.',
    },
    'What is your cancellation policy?': {
      q: 'Bagaimana kebijakan pembatalan Anda?',
      a: 'Pembatalan gratis hingga 48 jam sebelum keberangkatan. Pembatalan dalam 24–48 jam dapat dikenakan biaya 50%. Tidak datang dikenakan biaya penuh. Pembatalan karena cuaca dijadwalkan ulang atau dikembalikan dananya. Baca kebijakan pembatalan lengkap.',
    },
    'Can I book a private group?': {
      q: 'Bisakah saya memesan grup privat?',
      a: 'Ya. Grup privat tersedia di semua canyon, tergantung ketersediaan. Hubungi kami di WhatsApp dengan tanggal dan jumlah peserta yang Anda inginkan untuk penawaran privat.',
    },
  },
  articles: {
    'first-canyon': {
      kicker: 'Panduan pemula',
      title: 'Hari pertamamu canyoning di Bali: apa yang sebenarnya terjadi',
      meta: '12 November 2026 · 6 mnt baca · Tim Canyoning Bali',
      body: '<p>Canyoning adalah salah satu aktivitas yang terlihat mudah di foto dan terasa sangat berbeda saat Anda berdiri di tepi rappel pertama. Itu wajar. Kabar baiknya, hari canyon pemula dibangun dari langkah-langkah kecil yang terkendali — bukan lompatan besar ke hal yang tidak diketahui.</p><h3>Sebelum meninggalkan basecamp</h3><p>Pagi Anda dimulai dengan pemeriksaan perlengkapan dan pengarahan keselamatan. Pemandu akan memasang harness dan helm, menjelaskan isyarat tangan dan menunjukkan cara kerja sistem tali. Sampaikan cedera, obat, atau rasa takut ketinggian kepada mereka.</p><h3>Berlatih sebelum yang sesungguhnya</h3><p>Sebagian besar rute pemula mencakup latihan rappel pendek di dinding rendah. Anda belajar duduk di harness, mengontrol kecepatan, dan menjaga pijakan kaki.</p><h3>Rappel air terjun pertamamu</h3><p>Pemandu memasang tali, memeriksa perlengkapan Anda, dan tetap dekat. Anda melangkah mundur melewati tepian, menahan berat badan di harness, dan berjalan menuruni batu sementara air mengalir di samping Anda.</p><h3>Sisa hari</h3><p>Canyon pemula memadukan rappel dengan slide alami, renang singkat, dan berjalan melewati hutan. Lompatan opsional biasanya punya jalur alternatif.</p><h3>Seberapa bugar Anda harus?</h3><p>Anda harus nyaman berjalan di medan tidak rata dan nyaman di air. Anda tidak perlu kekuatan tubuh bagian atas atau pengalaman memanjat sebelumnya.</p><p>Persiapan terbaik adalah mental: perkirakan merasa gugup di tepi pertama, percayalah pada pemandu, dan beri diri Anda beberapa menit untuk menyesuaikan diri. Hampir semua orang melakukannya.</p>',
    },
    'choose-canyon': {
      kicker: 'Perbandingan canyon',
      title: 'Egar, Maboya atau Samba: cara memilih canyon Anda',
      meta: '4 November 2026 · 8 mnt baca · Tim Canyoning Bali',
      body: '<p>Ketiga canyon berada di Bali Utara dan semuanya dipandu oleh tim lokal. Perbedaannya bukan hanya tingkat kesulitan — tetapi bentuk hari Anda, kondisi air, tinggi rappel, dan seberapa besar petualangan yang ingin Anda rasakan.</p><h3>Canyon Egar — pengantar yang ramah</h3><p>Egar adalah titik masuk termudah. Harapkan rappel lebih pendek, slide alami yang seru, dan banyak waktu untuk menikmati pemandangan.</p><h3>Canyon Maboya — petualangan seimbang</h3><p>Maboya menambah rappel lebih besar dan suasana lebih terpencil tanpa menuntut pengalaman teknis.</p><h3>Canyon Samba — langkah naik</h3><p>Samba lebih panjang, lebih dalam, dan lebih menuntut. Rappelnya lebih besar, renangnya lebih aktif, dan canyon terasa lebih terpencil.</p><h3>Aturan praktis sederhana</h3><p>Jika pertama kali, pilih Egar. Jika ingin hari yang lebih besar dan nyaman di air, lihat Maboya. Jika Anda sudah tahu menyukai petualangan semacam ini, Samba menunggu.</p>',
    },
    'packing-list': {
      kicker: 'Perlengkapan & persiapan',
      title: 'Apa yang dibawa untuk canyoning (dan apa yang ditinggalkan)',
      meta: '28 Oktober 2026 · 5 mnt baca · Tim Canyoning Bali',
      body: '<p>Anda tidak perlu banyak barang untuk hari canyoning, dan sebagian besar perlengkapan teknis disediakan. Tujuannya tiba dengan tas kecil berisi barang yang cepat kering dan meninggalkan sisanya di hotel.</p><h3>Bawa ini</h3><ul><li><strong>Pakaian renang</strong> — dikenakan di bawah pakaian sebelum tiba.</li><li><strong>Celana pendek dan atasan cepat kering</strong> — hindari katun yang tetap berat dan dingin.</li><li><strong>Sepatu air atau sepatu olahraga bekas</strong> — yang mencengkeram dan bisa basah.</li><li><strong>Handuk dan satu set pakaian ganti</strong> — untuk setelah canyon.</li><li><strong>Tabir surya ramah terumbu</strong> — oleskan sebelum dan sesudah, bukan tepat sebelum rappel.</li></ul><h3>Tinggalkan ini</h3><ul><li>Perhiasan, cincin, dan aksesori longgar.</li><li>Kamera atau ponsel mahal tanpa pelindung air.</li><li>Celana jins katun, hoodie tebal, dan sandal jepit.</li></ul><h3>Apa yang kami sediakan</h3><p>Pemesanan Anda mencakup harness canyoning, helm, wetsuit dan perlengkapan tali, plus pemandu, pengarahan keselamatan, makan siang dan air minum.</p><p>Bawa ringan, datang lebih awal, dan jaga tas tetap rapi. Canyon yang mengurus sisanya.</p>',
    },
  },
  guides: {
    'Made W.': {
      role: 'Pemandu canyon utama',
      years: '10 tahun',
      bio: 'Lahir di Tabanan dan paling bahagia di air. Made hafal jalur musiman dan membaca canyon sebelum setiap penurunan.',
      languages: 'Inggris · Indonesia',
    },
    'Wayan S.': {
      role: 'Penanggung jawab keselamatan',
      years: '8 tahun',
      bio: 'Wayan memimpin pemeriksaan perlengkapan, kesiapan P3K dan keputusan debit air. Tenang, teliti dan selalu selangkah lebih maju.',
      languages: 'Inggris · Indonesia',
    },
    'Ketut A.': {
      role: 'Pemandu petualangan & fotografer',
      years: '6 tahun',
      bio: 'Ketut menjaga grup tetap bergerak dan mengabadikan hari itu agar Anda bisa tetap hadir. Tanyakan padanya spot foto terbaik.',
      languages: 'Inggris · Indonesia',
    },
  },
  quiz: {
    thrill: {
      q: 'Seberapa besar petualangan yang Anda inginkan?',
      options: [
        { label: 'Pengantar yang lembut', desc: 'Rappel, slide dan banyak waktu menikmati pemandangan.' },
        { label: 'Tantangan yang pas', desc: 'Turunan lebih besar, lebih banyak aksi, tetap dipandu setiap langkah.' },
        { label: 'Petualangan total', desc: 'Turunan teknis, rappel besar dan satu hari penuh.' },
      ],
    },
    swim: {
      q: 'Seberapa nyaman Anda di air?',
      options: [
        { label: 'Saya bisa mengapung', desc: 'Saya lebih suka tetap dekat tepian.' },
        { label: 'Saya bisa berenang', desc: 'Saya nyaman berenang jarak pendek.' },
        { label: 'Saya berenang dengan kuat', desc: 'Air dalam dan arus tidak menjadi masalah.' },
      ],
    },
    group: {
      q: 'Dengan siapa Anda datang?',
      options: [
        { label: 'Sendirian atau berdua', desc: 'Ritme pribadi dan suasana tenang.' },
        { label: 'Keluarga dengan anak', desc: 'Keselamatan dan kesenangan untuk semua usia.' },
        { label: 'Grup atau teman', desc: 'Energi, tantangan dan banyak tawa.' },
      ],
    },
  },
};
