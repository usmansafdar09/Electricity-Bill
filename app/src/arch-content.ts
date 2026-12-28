/**
 * Text for the "How it works" page, in English and Urdu.
 *
 * WHY a typed object and not the i18n dictionary: this page is long and
 * structured (stages, flows, steps). One interface that both languages must
 * satisfy makes the compiler catch a missing paragraph; arch-content.test.ts
 * also checks the lists have the same length in both languages.
 *
 * This page is for the public: no file, tool or internal names in it. NOTE: the Urdu text needs review by a native speaker.
 */
import type { Lang } from "./i18n";

/** Who does the work in a step: published data, our code, or the on-device text reader. */
export type Tag = "data" | "code" | "reader";

export interface Stage { title: string; tag: Tag; text: string }
export interface Step { tag: Tag; title: string; what: string; stops: string }
export interface Flow { id: string; title: string; sub: string; steps: Step[] }
export interface Lane { title: string; note: string; items: string[] }

export interface ArchContent {
  docTitle: string;
  back: string;
  brand: string;
  h1: string;
  lede: string;
  lock: string;
  toc: string;
  legend: Record<Tag, string> & { title: string };
  labels: { whatHappens: string; stops: string; showSteps: string; step: string };
  pipeline: { title: string; intro: string; stages: Stage[] };
  where: { title: string; intro: string; lanes: Lane[]; lock: string };
  flows: { title: string; intro: string; cards: Flow[] };
  sources: { title: string; intro: string };
  rules: { title: string; items: string[] };
  limits: { title: string; items: string[] };
  foot: string;
}

const en: ArchContent = {
  docTitle: "How it works · Where did my electricity bill go?",
  back: "← Back to the calculator",
  brand: "How it works",
  h1: "From a NEPRA document to your bill split, on your phone",
  lede: "This page shows where each number comes from, what runs where, and what stops the app from showing a wrong split.",
  lock: "🔒 No server, no account, no AI chatbot. Your bill stays on your phone.",
  toc: "On this page",
  legend: { title: "Who does the work", data: "Published data", code: "Our code", reader: "On-device text reader" },
  labels: { whatHappens: "What happens here", stops: "What it stops", showSteps: "Show each step", step: "Step" },
  pipeline: {
    title: "The pipeline",
    intro: "Seven stages, from a public document to the picture on your screen. The first four happen when rates change. The last three happen on your phone, every time you use the app.",
    stages: [
      { title: "Public sources", tag: "data",
        text: "The rates come from two published documents: the NEPRA determination for IESCO (7 Jan 2026) and the IESCO Tariff Guide (Feb 2026). We read the figures from the documents themselves, not from news or forums." },
      { title: "Saved copies", tag: "data",
        text: "A copy of each document is kept with the project. Every figure points to a row that names the publisher, the title and the web address, so anyone can check it." },
      { title: "Reference tables", tag: "data",
        text: "The figures sit in plain spreadsheet tables: the four cost parts NEPRA allows for IESCO, the retail rate for each unit slab including time-of-use, and the seasonal peak hours." },
      { title: "Build", tag: "code",
        text: "The tables are checked and packed into the app. A broken figure stops the update, so it never reaches your phone." },
      { title: "Your bill", tag: "reader",
        text: "You choose a photo or PDF of your bill, or type the amounts. A photo is read on your phone by a text-recognition model that runs inside the page. The image and the text are never uploaded or stored. You can always see the values and correct them." },
      { title: "Split and check", tag: "code",
        text: "Your units are priced slab by slab, then the energy cost is divided into capacity, energy and delivery. Adjustments, taxes and the surcharge are added. If the total does not match the amount payable within Rs 1, the app says so and shows no split." },
      { title: "Show", tag: "code",
        text: "The result appears as a ring chart, a Rs 100 grid and a plain-words summary, in English or Urdu. A share picture leaves out your name, address and account numbers. After the first visit the app also works offline." },
    ],
  },
  where: {
    title: "Where things run",
    intro: "Only the last box touches your bill, and the bill never leaves it.",
    lanes: [
      { title: "Public documents", note: "Published by NEPRA and IESCO", items: ["NEPRA determination", "IESCO tariff guide"] },
      { title: "Our build", note: "Once, when rates change", items: ["Reference tables", "Checks and tests", "The finished app"] },
      { title: "Your phone or browser", note: "Every time you use it", items: ["Photo reader", "Bill parser", "Split engine", "Screen and share picture"] },
    ],
    lock: "Your bill, photo and amounts stay inside this box.",
  },
  flows: {
    title: "Three things that can happen",
    intro: "Open a card to see each step, what it does, and what it stops from going wrong.",
    cards: [
      { id: "type", title: "A: you type your bill", sub: "Five steps", steps: [
        { tag: "code", title: "Check what you typed", what: "Each box is checked as you leave it: dates, whole units, amounts with commas.", stops: "A mistyped date or a letter in an amount reaching the maths." },
        { tag: "code", title: "Pick the rates for your bill date", what: "The slab and the rate row that was in force on your bill date are chosen. A bill newer than our latest NEPRA rates uses those, and says so.", stops: "Using this year's rates on an old bill." },
        { tag: "code", title: "Split the energy cost", what: "The cost of electricity is divided into capacity, energy and delivery using NEPRA's shares for IESCO.", stops: "A split that does not add up to the cost." },
        { tag: "code", title: "Add what the bill adds", what: "Adjustments, taxes, fees and the surcharge are placed in their own groups.", stops: "A charge being hidden. Anything not recognised goes to a visible 'other' group." },
        { tag: "code", title: "Reconcile or refuse", what: "The groups are added up and compared with the amount payable on your bill.", stops: "A wrong picture. If they differ by more than Rs 1 the app shows an error, not a chart." },
      ] },
      { id: "photo", title: "B: you take a photo", sub: "Five steps", steps: [
        { tag: "code", title: "Keep the photo in the page", what: "The picture is held in the browser's memory only, and forgotten when the reading ends.", stops: "Your bill being uploaded or saved anywhere." },
        { tag: "code", title: "Make two clean copies", what: "The photo is enlarged and turned into two versions, one high-contrast black and white and one grey.", stops: "A coloured background or a faint print hiding the digits." },
        { tag: "reader", title: "Read the text", what: "A text-recognition model, downloaded once and then run on your phone, reads each copy.", stops: "Needing an internet connection or a cloud service to read your bill." },
        { tag: "code", title: "Find the values and agree them", what: "Each reading is searched for the amounts and the meter rows. The readings are then combined, and amounts that cannot all be true together are thrown out.", stops: "A misread digit, such as a percentage taken for an amount." },
        { tag: "code", title: "Show a summary, and ask you to check doubts", what: "You see the main figures and one button. If a figure is missing or the rest of the bill does not back it up, the boxes open with it highlighted.", stops: "A neat explanation built on a misread number." },
      ] },
      { id: "rates", title: "C: a rate changes", sub: "Four steps", steps: [
        { tag: "data", title: "Read the new document", what: "A new NEPRA decision or IESCO tariff guide is read, and the changed rows are copied into the tables with their source.", stops: "A figure with no source." },
        { tag: "code", title: "Check the new figures", what: "Every table is checked for missing or impossible values and dates.", stops: "A broken row reaching the app." },
        { tag: "code", title: "Run the tests", what: "Tests price known bills slab by slab, check the split adds up, and check both languages have the same text.", stops: "A new rate quietly breaking an old result." },
        { tag: "code", title: "Publish the update", what: "The updated app is published, and phones pick it up on the next visit.", stops: "People seeing stale rates for long." },
      ] },
    ],
  },
  sources: { title: "Where the numbers come from", intro: "Every rate in the app traces to one of these published documents." },
  rules: {
    title: "Rules it follows",
    items: [
      "The four cost parts come from NEPRA's average for IESCO. The app applies them to your bill as an estimate and labels it that way. It is not your meter's own measurement.",
      "If the pieces do not add up to the amount payable, the app says so instead of showing a neat but wrong picture.",
      "A line it cannot place goes into a visible group. It is never dropped or merged out of sight.",
      "Your bill, photo and amounts are not uploaded or saved. Only your language and theme choice are remembered on this device.",
      "It is an independent tool, not an official IESCO app, and it is not proof of a billing error.",
    ],
  },
  limits: {
    title: "What we have not confirmed",
    items: [
      "That a protected household that goes over 200 units pays its slab rate on all units. This is inferred from a sample bill.",
      "That the bill rounds the current-bill subtotal up to the next rupee. This is also inferred from a sample bill.",
      "That NEPRA's average shares hold on each separate slab. The app applies them as a modelling assumption.",
      "The seasonal peak hours come from a NEPRA decision about another company (PESCO) and should be confirmed on an IESCO notice.",
      "The Urdu text and photo reading need more checking on real bills.",
    ],
  },
  foot: "Independent tool, not an official IESCO app. Figures help you understand a bill. They are not an official bill, a legal opinion or proof of a billing error.",
};

const ur: ArchContent = {
  docTitle: "یہ کیسے کام کرتا ہے · میرا بجلی کا بل کہاں گیا؟",
  back: "← کیلکولیٹر پر واپس",
  brand: "یہ کیسے کام کرتا ہے",
  h1: "نیپرا کی دستاویز سے آپ کے بل کی تقسیم تک، آپ کے فون پر",
  lede: "اس صفحے پر دیکھیں کہ ہر عدد کہاں سے آتا ہے، کیا کہاں چلتا ہے، اور کون سی چیز ایپ کو غلط تقسیم دکھانے سے روکتی ہے۔",
  lock: "🔒 نہ سرور، نہ اکاؤنٹ، نہ اے آئی چیٹ بوٹ۔ آپ کا بل آپ کے فون پر ہی رہتا ہے۔",
  toc: "اس صفحے پر",
  legend: { title: "کام کون کرتا ہے", data: "شائع شدہ ڈیٹا", code: "ہمارا کوڈ", reader: "فون پر چلنے والا ٹیکسٹ ریڈر" },
  labels: { whatHappens: "یہاں کیا ہوتا ہے", stops: "یہ کیا روکتا ہے", showSteps: "ہر مرحلہ دیکھیں", step: "مرحلہ" },
  pipeline: {
    title: "پورا سلسلہ",
    intro: "ایک عوامی دستاویز سے آپ کی اسکرین کی تصویر تک سات مرحلے۔ پہلے چار تب ہوتے ہیں جب ریٹ بدلتے ہیں۔ آخری تین ہر بار آپ کے فون پر ہوتے ہیں جب آپ ایپ استعمال کرتے ہیں۔",
    stages: [
      { title: "عوامی ذرائع", tag: "data",
        text: "ریٹ دو شائع شدہ دستاویزات سے آتے ہیں: آئیسکو کے لیے نیپرا کا فیصلہ (7 جنوری 2026) اور آئیسکو کی ٹیرف گائیڈ (فروری 2026)۔ اعداد خود دستاویزات سے لیے گئے ہیں، خبروں یا فورمز سے نہیں۔" },
      { title: "محفوظ نقول", tag: "data",
        text: "ہر دستاویز کی ایک نقل پروجیکٹ کے ساتھ رکھی ہے۔ ہر عدد ایک ایسی قطار کی طرف اشارہ کرتا ہے جس میں ادارے کا نام، عنوان اور ویب پتہ ہے، تاکہ کوئی بھی جانچ سکے۔" },
      { title: "حوالہ جاتی جدول", tag: "data",
        text: "اعداد سادہ اسپریڈ شیٹ جدولوں میں ہیں: آئیسکو کے لیے نیپرا کے چار لاگتی حصے، ٹائم آف یوز سمیت ہر سلیب کا ریٹیل ریٹ، اور موسمی پیک اوقات۔" },
      { title: "تیاری", tag: "code",
        text: "جدول جانچ کر ایپ میں شامل کیے جاتے ہیں۔ کوئی عدد خراب ہو تو تازہ کاری رک جاتی ہے، تاکہ وہ آپ کے فون تک نہ پہنچے۔" },
      { title: "آپ کا بل", tag: "reader",
        text: "آپ بل کی تصویر یا PDF منتخب کرتے ہیں، یا رقوم خود لکھتے ہیں۔ تصویر آپ کے فون پر صفحے کے اندر چلنے والا ٹیکسٹ پہچاننے والا ماڈل پڑھتا ہے۔ تصویر اور متن کبھی اپ لوڈ یا محفوظ نہیں ہوتے۔ آپ ہمیشہ اعداد دیکھ کر درست کر سکتے ہیں۔" },
      { title: "تقسیم اور جانچ", tag: "code",
        text: "آپ کے یونٹ سلیب بہ سلیب لگائے جاتے ہیں، پھر بجلی کی قیمت کیپیسٹی، انرجی اور ڈیلیوری میں بانٹی جاتی ہے۔ ایڈجسٹمنٹ، ٹیکس اور سرچارج شامل ہوتے ہیں۔ اگر کل رقم قابلِ ادائیگی رقم سے ایک روپے سے زیادہ مختلف ہو تو ایپ بتا دیتی ہے اور تقسیم نہیں دکھاتی۔" },
      { title: "نتیجہ", tag: "code",
        text: "نتیجہ انگریزی یا اردو میں رنگ دار دائرے، سو روپے کے خانوں اور آسان الفاظ کے خلاصے کی صورت میں آتا ہے۔ شیئر والی تصویر میں آپ کا نام، پتہ اور اکاؤنٹ نمبر شامل نہیں ہوتے۔ پہلی بار کھولنے کے بعد ایپ آف لائن بھی چلتی ہے۔" },
    ],
  },
  where: {
    title: "کیا کہاں چلتا ہے",
    intro: "صرف آخری خانہ آپ کے بل کو چھوتا ہے، اور بل اس سے باہر نہیں جاتا۔",
    lanes: [
      { title: "عوامی دستاویزات", note: "نیپرا اور آئیسکو کی شائع کردہ", items: ["نیپرا کا فیصلہ", "آئیسکو ٹیرف گائیڈ"] },
      { title: "ہماری تیاری", note: "ایک بار، جب ریٹ بدلیں", items: ["حوالہ جاتی جدول", "جانچ اور ٹیسٹ", "تیار ایپ"] },
      { title: "آپ کا فون یا براؤزر", note: "ہر بار استعمال پر", items: ["تصویر پڑھنا", "بل کا تجزیہ", "تقسیم کا انجن", "اسکرین اور شیئر تصویر"] },
    ],
    lock: "آپ کا بل، تصویر اور رقوم اسی خانے کے اندر رہتی ہیں۔",
  },
  flows: {
    title: "تین صورتیں",
    intro: "کوئی کارڈ کھولیں اور ہر مرحلہ دیکھیں: وہ کیا کرتا ہے اور کس غلطی کو روکتا ہے۔",
    cards: [
      { id: "type", title: "الف: آپ بل خود لکھتے ہیں", sub: "پانچ مراحل", steps: [
        { tag: "code", title: "جو لکھا اسے جانچنا", what: "ہر خانہ چھوڑتے ہی جانچا جاتا ہے: تاریخیں، پورے یونٹ، کوما والی رقوم۔", stops: "غلط تاریخ یا رقم میں حرف کا حساب میں پہنچ جانا۔" },
        { tag: "code", title: "بل کی تاریخ کے ریٹ چننا", what: "بل کی تاریخ پر نافذ سلیب اور ریٹ کی قطار چنی جاتی ہے۔ نیپرا کے تازہ ترین ریٹ سے نئے بل پر وہی ریٹ لگتے ہیں، اور یہ بتایا جاتا ہے۔", stops: "پرانے بل پر اس سال کے ریٹ لگ جانا۔" },
        { tag: "code", title: "بجلی کی قیمت بانٹنا", what: "بجلی کی قیمت آئیسکو کے لیے نیپرا کے حصوں کے مطابق کیپیسٹی، انرجی اور ڈیلیوری میں بانٹی جاتی ہے۔", stops: "ایسی تقسیم جو قیمت کے برابر نہ ہو۔" },
        { tag: "code", title: "بل کے اضافی حصے شامل کرنا", what: "ایڈجسٹمنٹ، ٹیکس، فیس اور سرچارج اپنے اپنے گروپ میں رکھے جاتے ہیں۔", stops: "کسی چارج کا چھپ جانا۔ جو پہچانا نہ جائے وہ نظر آنے والے 'دیگر' گروپ میں جاتا ہے۔" },
        { tag: "code", title: "ملائیں یا انکار کریں", what: "گروپوں کا جمع بل کی قابلِ ادائیگی رقم سے ملایا جاتا ہے۔", stops: "غلط تصویر۔ فرق ایک روپے سے زیادہ ہو تو ایپ چارٹ نہیں بلکہ غلطی دکھاتی ہے۔" },
      ] },
      { id: "photo", title: "ب: آپ تصویر کھینچتے ہیں", sub: "پانچ مراحل", steps: [
        { tag: "code", title: "تصویر صفحے کے اندر رکھنا", what: "تصویر صرف براؤزر کی میموری میں رہتی ہے اور پڑھائی ختم ہوتے ہی بھلا دی جاتی ہے۔", stops: "آپ کے بل کا کہیں اپ لوڈ یا محفوظ ہو جانا۔" },
        { tag: "code", title: "دو صاف نقول بنانا", what: "تصویر بڑی کی جاتی ہے اور دو صورتوں میں بدلی جاتی ہے: ایک تیز تضاد والی سیاہ و سفید اور ایک سرمئی۔", stops: "رنگین پس منظر یا ہلکی چھپائی کا ہندسے چھپا لینا۔" },
        { tag: "reader", title: "متن پڑھنا", what: "متن پہچاننے والا ماڈل، جو ایک بار ڈاؤن لوڈ ہو کر آپ کے فون پر چلتا ہے، ہر نقل پڑھتا ہے۔", stops: "بل پڑھنے کے لیے انٹرنیٹ یا کلاؤڈ سروس کی ضرورت پڑنا۔" },
        { tag: "code", title: "اعداد ڈھونڈنا اور آپس میں ملانا", what: "ہر پڑھائی میں رقوم اور میٹر کی قطاریں ڈھونڈی جاتی ہیں۔ پھر پڑھائیاں ملائی جاتی ہیں اور جو رقوم ایک ساتھ سچ نہیں ہو سکتیں وہ نکال دی جاتی ہیں۔", stops: "کسی ہندسے کی غلط پڑھائی، جیسے فیصد کو رقم سمجھ لینا۔" },
        { tag: "code", title: "خلاصہ دکھانا، اور شک والے اعداد جانچنے کو کہنا", what: "آپ کو اہم اعداد اور ایک بٹن نظر آتا ہے۔ اگر کوئی عدد نہ پڑھا جائے یا باقی بل اس کی تائید نہ کرے تو خانے کھل جاتے ہیں اور وہ نمایاں ہوتا ہے۔", stops: "غلط پڑھے گئے عدد پر بنی ہوئی صاف ستھری وضاحت۔" },
      ] },
      { id: "rates", title: "ج: ریٹ بدل جائے", sub: "چار مراحل", steps: [
        { tag: "data", title: "نئی دستاویز پڑھنا", what: "نیپرا کا نیا فیصلہ یا آئیسکو کی ٹیرف گائیڈ پڑھی جاتی ہے اور بدلی ہوئی قطاریں ماخذ سمیت جدولوں میں درج ہوتی ہیں۔", stops: "ایسا عدد جس کا ماخذ نہ ہو۔" },
        { tag: "code", title: "نئے اعداد کی جانچ", what: "ہر جدول میں غائب یا ناممکن اعداد اور تاریخیں جانچی جاتی ہیں۔", stops: "خراب قطار کا ایپ تک پہنچ جانا۔" },
        { tag: "code", title: "ٹیسٹ چلانا", what: "ٹیسٹ جانے پہچانے بلوں کو سلیب بہ سلیب لگاتے ہیں، تقسیم کا جمع جانچتے ہیں، اور دونوں زبانوں کا متن ایک جیسا ہونے کی تصدیق کرتے ہیں۔", stops: "نئے ریٹ کا خاموشی سے پرانے نتیجے کو بگاڑ دینا۔" },
        { tag: "code", title: "تازہ ایپ شائع کرنا", what: "تازہ ایپ شائع کی جاتی ہے اور فون اگلی بار کھولنے پر اسے لے لیتے ہیں۔", stops: "لوگوں کا دیر تک پرانے ریٹ دیکھتے رہنا۔" },
      ] },
    ],
  },
  sources: { title: "اعداد کہاں سے آتے ہیں", intro: "ایپ کا ہر ریٹ ان شائع شدہ دستاویزات میں سے کسی ایک تک پہنچتا ہے۔" },
  rules: {
    title: "یہ کن اصولوں پر چلتا ہے",
    items: [
      "چار لاگتی حصے آئیسکو کے لیے نیپرا کی اوسط سے آتے ہیں۔ ایپ انہیں آپ کے بل پر اندازے کے طور پر لگاتی ہے اور یہی لکھتی ہے۔ یہ آپ کے میٹر کی اپنی ناپ نہیں۔",
      "اگر حصے قابلِ ادائیگی رقم کے برابر نہ ہوں تو ایپ صاف بتا دیتی ہے، خوبصورت مگر غلط تصویر نہیں دکھاتی۔",
      "جو لائن پہچانی نہ جائے وہ نظر آنے والے گروپ میں جاتی ہے۔ اسے کبھی چھپایا یا ضم نہیں کیا جاتا۔",
      "آپ کا بل، تصویر اور رقوم اپ لوڈ یا محفوظ نہیں ہوتیں۔ صرف زبان اور تھیم کا انتخاب اس ڈیوائس پر یاد رہتا ہے۔",
      "یہ ایک آزاد ٹول ہے، آئیسکو کی سرکاری ایپ نہیں، اور بلنگ کی غلطی کا ثبوت نہیں۔",
    ],
  },
  limits: {
    title: "جن باتوں کی ہم نے تصدیق نہیں کی",
    items: [
      "یہ کہ 200 یونٹ سے اوپر جانے والا محفوظ گھرانہ تمام یونٹوں پر اپنے سلیب کا ریٹ دیتا ہے۔ یہ ایک نمونہ بل سے اخذ کیا گیا ہے۔",
      "یہ کہ بل موجودہ بل کا ذیلی مجموعہ اگلے روپے تک اوپر گول کرتا ہے۔ یہ بھی ایک نمونہ بل سے اخذ کیا گیا ہے۔",
      "یہ کہ نیپرا کے اوسط حصے ہر الگ سلیب پر بھی صحیح ہیں۔ ایپ انہیں ماڈلنگ کے مفروضے کے طور پر لگاتی ہے۔",
      "موسمی پیک اوقات ایک دوسری کمپنی (پیسکو) کے بارے میں نیپرا کے فیصلے سے آئے ہیں اور آئیسکو کے نوٹس سے ان کی تصدیق ہونی چاہیے۔",
      "اردو متن اور تصویر پڑھنے کو حقیقی بلوں پر مزید جانچ کی ضرورت ہے۔",
    ],
  },
  foot: "آزاد ٹول، آئیسکو کی سرکاری ایپ نہیں۔ اعداد بل سمجھنے میں مدد دیتے ہیں۔ یہ سرکاری بل، قانونی رائے یا بلنگ کی غلطی کا ثبوت نہیں۔",
};

export const content: Record<Lang, ArchContent> = { en, ur };
