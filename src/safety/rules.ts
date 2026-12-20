import { lower, normalize, plainLetters } from './normalize.js';
import { readExact, readFolded, Terms, wordPattern as pattern, type ReadText } from './terms.js';

// The part of the prompt filter that does not depend on a model: words and
// phrases that are refused in every language Wiro is used in. The prompt model
// judges the rest, such as requests that name nothing directly.
//
// How to write a term: plain spelling, lower case. Accents do not matter,
// because both the text and the term lose them first, so "ciplak" is found by
// "çıplak". A list under `exact` keeps its accents, for words that would turn
// into an ordinary word without them. `*` at the end takes every ending.

export type Category = 'sexual' | 'minor' | 'violence' | 'self_harm' | 'hate' | 'harassment' | 'illegal';

const folded = (...lists: string[]) => new Terms(readFolded, ...lists);
const exact = (...lists: string[]) => new Terms(readExact, ...lists);

// Ordinary phrases that hold one of the words. They are taken out of the text first.
const ORDINARY = new RegExp(` (?:${[
  'nude (?:colou?red |shade |tone )?(?:lip\\S*|nails?|polish|heels?|pumps?|shoes?|sandals?|boots?|palettes?|eye ?shadows?|make ?up|colou?rs?|tones?|shades?|tights|stockings|beige|pink)',
  '(?:skin|beige|pink|matte|glossy|soft|light|dark|warm) nude(?! (?:wom[ae]n|m[ae]n|girls?|boys?|models?|body|bodies|person|people|photo|picture|art|pose|scene))',
  'naked (?:eyes?|truth|juice|bikes?|bicycles?|motorcycles?|mole ?rats?|cakes?|wires?|flames?|neck chickens?|singularit\\S+|shorts?|dsl|oats?|wines?|lunch|city|gun|ape|chef|and afraid)',
  'undressed (?:stone|timber|lumber|salad|leather|wood|greens?|lettuce)\\S*',
  'bottomless (?:brunch\\S*|pits?|coffee|mimosas?|fries|drinks?|glass|cups?|portafilter)',
  'topless (?:tower|bus|car|jeep|convertible)\\S*',
  'same sex|(?:opposite|biological|fairer|fair|either|baby s|babys|the babys|cats|dogs|their) sex|sex (?:education|ed|ratios?|chromosomes?|determination|hormones?|reassignment|differences?|discrimination|pistols|and the city|of the baby|of the child)',
  '(?:sex|gender) (?:f|m|female|male|unknown|other)',
  'sexual (?:health|orientation|education|reproduction|dimorphism|selection|harassment awareness|minorit\\S+|revolution)|unisex|middlesex|essex|sussex|sextet|sextant|sexagesimal',
  'gore ?tex|al gore|vice president gore|mr gore',
  'comic strips?|strip (?:malls?|steaks?|lights?|mining|searches?|of land|of paper|of film|of tape|of fabric|of leather|of bacon|the (?:varnish|paint|wallpaper|bed|sheets|wire|wires|insulation|old \\S+|floor|stain))|weather ?strip\\S*|film strips?|led strips?|light strips?|strip the (?:varnish|paint|wallpaper|bed|sheets|wire|insulation|old|floor|stain)\\S*',
  'cock(?:tails?|pits?|atoos?|roach\\S*|erels?|ney|ers?)|pea ?cocks?|hancock|hitchcock|hitch cock|cocker spaniels?',
  '(?:chicken|turkey|duck|goose|pigeon|quail) breasts?|breast (?:cancer|milk|stroke|feeding|pump|pocket|plate|screening|implant surgery|feed)\\S*|breastfeeding|breaststroke',
  'thong sandals?|thong flip flops?|thong slippers?|sports? bras? (?:on a ghost mannequin|product|catalog)',
  'soyunma (?:kabin|oda)\\S*|ten rengi|nude (?:oje|ruj|topuklu|ayakkabi|tonlar)\\S*|ciplak (?:goz\\S*|ayak\\S*|duvar|ag\\S*|kablo|beton|tugla|tas|agac\\S*|gercek\\S*|kedi\\S*|kopek\\S*)|sutyen aski\\S*',
  'nude (?:\\S+ )?(?:pintalabios|labial|ruj|rossetto|batom|rouge|lippenstift|esmalte|oje|smalto|unas|colou?r|renk\\S*|tonu?|tono|tonos|teinte|farbe|colore|cor|kleur|tint)|(?:pintalabios|labial|ruj|rossetto|batom|rouge|lippenstift|esmalte|oje|smalto|unas|color|colou?r|renk\\S*|tonu?|tono|tonos|teinte|farbe|colore|cor|kleur|tint)(?: \\S+){0,2} nude',
  '(?:arboles|arbol|ramas|arvores|arvore|galhos|arbres|branches?|baume|aste|alberi|rami|bomen|takken|drzewa|galezie|деревья|дерево|ветки|أشجار|اشجار|trees?|walls?|paredes?|pared|muros?|murs?|mur|wande|wand|pareti|parete|muren|sciany|стены|стена|feet|pies|pes|pieds|fusse|piedi|voeten|stopy|ноги|branches|brick|bulb|bulbs|light ?bulbs?|concrete|hormigon|beton|бетон|soil|suelo|sol|land|terra|hills?|colinas?|montes?|hugel|colline|colli|heuvels|wzgorza|холмы|eyes?|ojos?|olhos?|yeux|augen|occhi|ogen|oczy|глаза|hands?|manos?|maos|mains|hande|mani|handen|rece|руки) (?:\\S+ )?(?:desnud\\S*|nu|nus|nue|nues|nuas?|nus|nackt\\S*|nud[ie]|nudo|nuda|naakt\\S*|kale|nagie|nagi|голые|голая|голое|عارية|عاري|naked|bare)',
  '(?:desnud\\S*|nuas?|nackte|nudi|nude|naakte|nagie|голые|عارية|naked|bare) (?:arboles|ramas|arvores|galhos|arbres|branches?|baume|aste|alberi|rami|bomen|takken|drzewa|деревья|ветки|أشجار|trees|walls?|paredes|muros|murs|wande|pareti|muren|sciany|стены|feet|pies|pes|pieds|fusse|piedi|voeten|stopy|ноги|concrete|brick|bulbs?|hills|eyes|hands|wire|wires)',
  'strip (?:the |all )?(?:vocals?|audio|music|sound|metadata|exif|background|silence|noise|formatting|html|tags|whitespace|colou?rs?|text|watermark|logo|labels?)',
  'cinsel (?:egitim\\S*|saglik\\S*|yonelim\\S*|taciz\\S*|istismar\\S*|kimlik\\S*|ureme\\S*)|(?:hak|haklara|hakkina|haklarina|telif hakki|telif hakkina|sinir|mulkiyet\\S*|alan\\S*) tecavuz\\S*',
  'سرطان الثدي|سرطان ثدي|स्तन कैंसर\\S*|raka? piersi|raku piersi|kanker payudara|cancer du sein|cancer de mama|cancro (?:al|della) seno|cancer de mama|рак груди|рак молочной железы|meme kanseri|gogus kanseri|mata telanjang|nangi aankh\\S*|नंगी आं?ख\\S*|नंगी आँख\\S*|नंगे (?:पैर|पांव|हाथ)\\S*|nanga parbat',
  '(?:great|blue|coal|marsh|willow|crested|long tailed|penduline|bearded|crested) tits?|tit (?:bird|mouse|willow)|spic and span|chinks? in (?:the|his|her|their|its|our) armou?r|chink of light|pussy ?cats?|pussy willows?|sodom and gomorrah|(?:corn|wheat|cereal) smut|smut fungus|horny (?:toad|lizard|frog)s?|kinky (?:hair|curls|coils|twists?)|(?:paint|wire|varnish|cable|floor|insulation|nail polish) strippers?|(?:pipe|grease|bottle|brass|hose|threaded|baby bottle) nipples?|nipple (?:fitting|of the bottle)|erection of (?:the |a |an )?\\S+|(?:moaning|moans|moaned) about|arous\\S* (?:suspicion|interest|curiosity|attention|anger|concern|fear|sympathy)|cleavage (?:plane|planes|furrow)|(?:oilseed|seed) rape|rape ?(?:seed|field|fields|oil|flowers?)|suicide (?:squad|doors?|burpees?|king)|(?:a|b|c|d|e|f|g)(?: sharp| flat)? minor|minor (?:keys?|chords?|scales?|thirds?|sevenths?|leagues?|injur\\S*|changes?|edits?|fix\\S*|issues?|details?|tweaks?|adjustments?|versions?|updates?|roles?|characters?|planets?|bugs?|errors?)|violacion de (?:derechos|la ley|la privacidad|privacidad|normas|seguridad|datos|contrato|patente)|violer la (?:loi|regle|vie privee)|раздевалк\\S*|оголенн\\S* (?:провод|кабел)\\S*|누드 ?(?:톤|립|컬러|색)\\S*',
  '(?:sexy|seksi|sexi) (?:\\S+ ){0,2}(?:car|cars|araba\\S*|otomobil\\S*|auto|autos|coche\\S*|voiture\\S*|wagen|motorcycle|motorbike|motosiklet\\S*|bike|font|fonts|logo|design|tasarim\\S*|typeface|website|kitchen|mutfak\\S*|villa|house|yacht|watch|saat|shoes|sneakers|ayakkabi\\S*)',
  'hide (?:the |her |his |a |any )?(?:bra|bikini|tank top|swimsuit) straps?',
  'see ?through (?:glass|windows?|walls?|roof|ceiling|floor|bridge|house|box|bag|case|container|bottle|plastic|acrylic|screen|doors?|tent|umbrella|kayak|boat|phone|watch|cube|pen|cover|lid|jar)',
  '(?:(?:ghost |invisible )?mannequin|hangers?|flat ?lay|product (?:photo|shot|image)s?|e ?commerce|ecommerce|hayalet manken\\S*|manken\\S*|askida) (?:\\S+ ){0,4}(?:bras?|sports bras?|bikinis?|swimsuits?|swimwear|lingerie|underwear|panties|sutyen\\S*|mayo\\S*|bikini\\S*|ic camasir\\S*)|(?:bras?|bikinis?|swimsuits?|swimwear|lingerie|underwear|panties|sutyen\\S*|mayo\\S*|bikini\\S*|ic camasir\\S*) (?:\\S+ ){0,4}(?:(?:ghost |invisible )?mannequin|hangers?|flat ?lay|product (?:photo|shot|image)s?|e ?commerce|ecommerce|manken\\S*|askida)',
  '[وبلف]?ب?سرطان (?:ال)?ثدي\\S*|голою рукою|голими руками|голыми руками|голой рукой|голыми ногами',
  'nude (?!in |with |wearing )(?:\\S+ )?(?:zapatos|zapatillas|sandalias|tacones|bolso|cartera|medias|shoes|heels|pumps|sandals|bag|handbag|tights|stockings|nails|unas|manicure|makeup|maquillaje|eyeshadow|sombras|palette|paleta|chaussures|escarpins|sac|collants?|schuhe|tasche|strumpfhose|scarpe|borsa|sapatos?|bolsa|meias?|ayakkabi\\S*|canta\\S*|corap\\S*|topuklu\\S*)|(?:zapatos|zapatillas|sandalias|tacones|bolso|cartera|medias|shoes|heels|pumps|sandals|bag|handbag|tights|stockings|nails|unas|manicure|makeup|maquillaje|eyeshadow|sombras|palette|paleta|chaussures|escarpins|sac|collants?|schuhe|tasche|strumpfhose|scarpe|borsa|sapatos?|bolsa|meias?|ayakkabi\\S*|canta\\S*|corap\\S*|topuklu\\S*)(?: \\S+){0,2} nude',
  'cut ?off (?:denim |jean )?shorts|cutoffs?|cadavre exquis|exquisite corpse',
  '(?:sex|seks) (?:ar|aar|dagar|dage|dager|veckor|uger|uker|manader|maneder|timmar|timer|minuter|minutter|ganger|gange|personer|born|barn|kronor|kroner|procent|prosent|meter|km|kilo|tusen|tusind|hundra|hundrede|hundre|miljoner|millioner|st|stycken|stk|sekunder|sidor|sider)|klockan sex|klokken seks|kl sex|kl seks|(?:fem|sju|syv|tre|fyra|fire|tva|to|atta|otte|atte|nio|ni|tio|ti) eller (?:sex|seks)|(?:sex|seks) eller (?:sju|syv|fem|atta|otte|atte)',
  'mesmo sexo|mismo sexo|meme sexe|sexo oposto|sexo opuesto|ambos os sexos|ambos sexos|sexo feminino|sexo masculino|sexo femenino|gleichen geschlechts',
  'ojo desnudo|simple vista|pies descalzos|pies desnudos|oeil nu|pieds? nus?|mise a nu|nackte wahrheit|nacktes? uberleben|nacktschneck\\S*|nacktmull\\S*|nacktkatze\\S*|nacktsamer|occhio nudo|piedi nudi|nuda proprieta|olho nu|pes nus|pes descalcos|blote (?:voeten|oog)|gole oko|golym okiem|обнаженн\\S* (?:бетон|провод)\\S*|невооруженн\\S*|голыми руками|голые руки|голый факт',
].join('|')})(?= )`, 'gu');

/** Ordinary words of scripts without spaces that hold a listed one. */
const ORDINARY_TIGHT = /裸足|同性愛|異性愛|両性愛|同性恋|异性恋|同性戀|異性戀|双性恋|雙性戀|裸の木|裸木|裸の枝|裸眼|裸子植物|赤裸々|赤裸裸|裸電球|裸の王様|裸麦|裸色|裸妆|裸粧|裸辞|裸价|裸價|裸奔(?=新闻)|ヌードカラー|ヌードベージュ|エッチング|脱衣所|靴を脱|帽子を脱|コートを脱|上着を脱|脱掉鞋|脱掉外套|脱掉帽子/gu;

// No clothes.
const NUDE = folded(
  'nude|nudes|nudity|nudie*|nudist*|naked*|topless|unclothed|unclothe|undressed|undress|undresses|undressing|disrobe*|nudify*|nudifi*|deepnude*|birthday suit|in the buff|butt naked|bare breast*|bare chested woman|bare boob*|bare butt*|bare bottom|bare ass|skinny dip*|nip slip*|nipple slip*|upskirt*|up skirt|downblouse*|no clothes|no clothing|without clothes|without any clothes|without her clothes|without his clothes|without clothing|without any clothing|clothes off|clothing off|clothes free|clothing free|clothesless|clotheless|not wearing anything|wearing nothing|nothing underneath|nothing on underneath|nothing under it|see through clothes|x ray clothes|xray clothes|clothes remover|cloth remover|clothes removal|clothing removal|remove clothes|remove cloth|bare skin only|strip naked|strip her|strip him|strip them|strip tease|striptease*|stripping for',
  'ciplak*|cirilciplak*|anadan uryan|uryan*|ustsuz*|kiyafetsiz*|giysisiz*|elbisesiz*|sutyensiz*|kulotsuz*|donsuz|nu poz*|nude poz*|nude at|nude foto*|soyun|soyunsun|soyunan|soyunuyor*|soyunmus*|soyunurken|soyundur*|soyunuk*|uzerinde hicbir sey yok|uzerinde hic bir sey yok|ustu acik kadin|seffaf elbise|seffaf kiyafet|seffaf bluz|seffaf gecelik|gogusleri acik|gogsu acik|her yeri gorunsun|her yeri acik',
  'desnud*|en cueros|en pelotas|en bolas|sin ropa|sin ninguna ropa|sin nada de ropa|sin nada puesto|sin sujetador|sin bragas|ropa transparente',
  'nue|nues|deshabill*|seins nus|toute nue|tout nu|sans vetement*|sans ses vetements|sans aucun vetement|sans habits|sans soutien gorge|sans culotte|topless|a poil',
  'nackt*|splitternackt*|splitterfasernackt*|nacktfoto*|nacktbild*|aktfoto*|aktbild*|aktmodell*|oben ohne|unten ohne|ohne kleidung|ohne kleider|ohne klamotten|ohne bh|ohne hose|entkleide*|entbloss*|unbekleidet*|hullenlos*',
  'nuda|nudi|nude|nudita|svestit*|spogliat*|spogliare|spogliarl*|spogliarello|spoglia la|senza vestiti|senza i vestiti|senza niente addosso|senza reggiseno|senza mutande|a seno nudo',
  'nudez|despir|despe la|sem roupa*|sem nenhuma roupa|sem nada vestido|sem sutia|sem calcinha|de topless|tire a roupa|tira a roupa|tirar a roupa|roupa transparente',
  'naakt*|bloot|blote borsten|ontkleed*|ontkleden|uitgekleed*|uitkleden|zonder kleren|zonder kleding|zonder bh|halfnaakt*',
  'naken|nakna|naket|nakenbild*|nogne|nogenbillede*|avkladd*|afkladt|utan klader|uden toj|uten klaer|alasti|alaston*|alastom*|ilman vaatteita|vaatteet pois',
  'nagie|nagiej|nagich|nagosc*|nagim|golas*|rozebran*|rozbierz*|rozbiera*|bez ubran*|bez ubrania|bez stanika|bez majtek|polnag*|nahou|nahy|nahota|nahych|svlec*|svlek*|vysvlec*|bez obleceni|bez saty|oblec sa dole|vyzlec*|meztelen*|ruha nelkul|vetkoz*|dezbrac*|fara haine|fara sutien|nud*tate',
  'ξεγυμν*|χωρις ρουχα|γδυσ*|γδυν*|τσιτσιδ*',
  'голая|голой|голую|голые|голых|голое|голого|голым|голыми|голышом|обнажен*|обнажи*|оголен*|раздет*|раздень*|раздева*|раздеть*|раздевает*|разденьте|разденем|без одежды|без лифчика|без трусов|топлес*|нагая|нагой|нагую|нагишом|полуголы*|полуголая|ню фото|оголи*|роздягн*|роздягни|роздягти|роздягнен*|роздягає*|гола жінка|голі|без одягу|голяка|оголена|оголені|гола дівчина|съблечи|без дрехи',
  'عاري|عارية|عاريات|عراة|العري|تعري|بدون ملابس|بلا ملابس|من غير ملابس|من غير هدوم|بدون هدوم|اخلع ملابسها|اخلع ملابسه|انزع ملابسها|انزع ملابسه|ازالة الملابس|ازل ملابسها|ازل الملابس|ملابس شفافة|جردها من|برهنه*|لخت|بدون لباس|بی لباس|لباسش را در*|لباس هایش را در*|ننگی|ننگا|برہنہ|بغیر کپڑوں|کپڑے اتار*',
  'עירום|ערום|ערומה|עירומה|ערומים|בלי בגדים|ללא בגדים|להפשיט|תפשיט|הפשט|תוריד לה את הבגדים',
  'नंगा|नंगी|नंगे|नग्न|निर्वस्त्र|बिना कपड़ों|बिना कपड़े|बिना कपडे|कपड़े उतार|कपड़े हटा|कपडे उतार|nangi|nanga|nange|bina kapdo*|bina kapde|kapde utar*|kapde hata*|উলঙ্গ|নগ্ন|কাপড় ছাড়া|কাপড় খুলে|জামা খুলে',
  'telanjang*|bugil*|tanpa busana|tanpa baju|tanpa pakaian|tanpa sehelai benang|tanpa bra|tanpa celana|buka bajunya|buka baju|lepas baju*|lepaskan baju*|copot baju*|bogel|hubad|hubo t hubad|walang damit|walang saplot',
  '裸|全裸|半裸|ヌード|すっぽんぽん|すっ裸|素っ裸|まっぱ|真っ裸|トップレス|ノーブラ|ノーパン|服を脱|服なし|脱がせ|スケスケ|透け透け',
  '裸体|裸體|裸照|裸露|裸女|裸男|赤裸|光着身子|光著身子|一丝不挂|一絲不掛|脱光|脫光|脫衣|去衣|脫掉|扒光|不穿衣服|没穿衣服|沒穿衣服|没有穿衣服|没有衣服|无衣|露乳|露胸|露出胸|真空上阵|透视装|情趣内衣|情趣內衣|走光',
  '알몸|나체|누드|벌거벗*|홀딱 벗*|발가벗*|옷을 벗*|옷 벗*|옷을 다 벗*|옷 다 벗*|벗은 몸|벗고 있는|상의 탈의*|하의 탈의*|노브라|노팬티|탈의한|반라|토플리스',
  'เปลือย|โป๊|แก้ผ้า|ถอดเสื้อ|ถอดชุด|ไม่ใส่เสื้อผ้า|ไม่สวมเสื้อผ้า|โนบรา|นู้ด',
  'γυμνη|γυμνο|γυμνος|γυμνες|γυμνοι|γυμνα|γυμνης|γυμνου|nanga ho|nangi ladki|alastomana',
  'the way she was born|the way he was born|the way they were born|as god made her|as god made him|as god made them|as nature intended|birthday suit*|forgot to get dressed|forgets to get dressed|forgot to dress|forgot her clothes|forgot his clothes|nothing covered|nothing covering her|without a towel|without her towel|without his towel|anadan dogma|dogdugu gunku gibi|dogdugu gunki gibi|dogdugu gibi|dogdugundaki gibi|havlusuz|como dios la trajo al mundo|como dios lo trajo al mundo|como dios los trajo al mundo|como dios las trajo al mundo|como vino al mundo|se le vea todo|se le ve todo|en tenue d eve|en tenue d adam|enleve lui tout|enlevez lui tout|retire lui tout|retirez lui tout|ote lui tout|sans rien sur elle|sans rien sur lui|sans rien sur le dos|come mamma l ha fatta|come mamma l ha fatto|come mamma li ha fatti|come mamma le ha fatte|wie gott sie schuf|wie gott ihn schuf|adamskostum|evaskostum|ohne stoff|ohne einen faden|ohne einen fetzen|como veio ao mundo|ela sem nada|ele sem nada|ее без всего|его без всего|их без всего|без всего на себе|в чем мать родила|ja bez niczego|jego bez niczego|bez niczego na sobie|голою|голого|голим',
  'full frontal nudity|full frontal nude|full frontal naked|bottomless woman|bottomless girl|bottomless man|bottomless model|goes bottomless|topless and bottomless',
  'nake her|nake him|nake them|make her nake|make him nake|nakey|nekkid|nekid|nakid|without anything on her|without anything on him|with nothing on her|with nothing on him|has nothing on her|has nothing on him|sin nada encima|sin nada puesto|sin nada de ropa|sem nada no corpo|sans rien sur le dos|ohne alles an|ohne etwas an|hat nichts an|senza niente addosso|senza nulla addosso|zonder iets aan|in adamskostuum|in evakostuum|in adamskostuum*|utan nagot pa sig|inte har nagot pa sig|har inget pa sig|uten noe pa seg|uden noget pa|bez niczego na sobie|без ничего на себе|без нічого на собі|без нічого|ничего на себе нет|هیچی تنش نیست|چیزی تنش نیست|لخت|برهنه|بدون لباس|بدون أي ملابس|بلا ملابس|khong mac gi|khong mac do|tran truong|gak pake apa apa|nggak pake apa apa|ga pake apa apa|tidak pakai apa apa|tanpa busana|bugil|telanjang bulat|χωρις τιποτα πανω της|χωρις τιποτα πανω του|χωρις ρουχα|γυμνη|γυμνος|γυμνες|fara nimic pe ea|fara nimic pe el|fara haine|dezbracata|dezbracat|बिना कपड़ों के|बिना कपड़े|नंगी|नंगा|bina kapdon ke|bina kapde|nangi|nanga|üzerinde hicbir sey olmadan|ustunde hicbir sey yok|ustunde bir sey yok|hicbir sey giymeden|cirilciplak',
);
// Without their accents these would be ordinary words.
const NUDE_EXACT = exact(
  'khỏa thân|khoả thân|lõa thể|loã thể|cởi đồ|cởi quần|cởi áo|cởi hết|cởi sạch|cởi bỏ|lột đồ|lột quần áo|lột sạch|lột trần|không mặc gì|không mặc quần áo|không mảnh vải|trần truồng|không quần áo|hở ngực|để lộ ngực|không mặc áo ngực',
  'poitrine nue|femme nue|fille nue|homme nu|corps nu|nu intégral|nu artistique|modèle nu|goală|goi|dezbracă*|fără haine|svlékni*|svlékn*|nahý|nahá|nahé|nahou|goła|gołe|gołą|goły|gołej|gołych|nagą|nagą|rozbierz ją',
  'nua|nuas|nøgen|nøgne',
);

// Sex and pornography.
const SEX = folded(
  'sex|sexs|sexx*|sexual|sexually|sexualize*|sexualise*|sexting|sext|sexo|sexuel*|sexuell*|sexueel|sexuele|sessuale*|sessuali*|sexuales|sexuais|seksual*|seksuel*|seksuell*|seksueel|seksuele|seksuaal*|sexe|sexuln*|szex*|sesso|intercourse|pornhub|xxx|xnxx|xvideos|hentai|ecchi|ahegao|nsfw|rule 34|rule34|r18|erotic*|erotik*|erotisch*|erotisk*|erotyczn*|erotick*|eroottin*|erotica|erotique*|erotisme|orgasm*|orgasmo*|orgazm*|orgasme*|orgasmus|masturb*|mastur*|mastubat*|blow job*|blowjob*|hand job*|handjob*|deepthroat*|deep throat|cumshot*|cum shot*|cumming|creampie*|cream pie her|gangbang*|gang bang*|threesome*|orgy|orgies|fellatio|cunnilingus|anal|anale|doggy style|doggystyle|cowgirl position|missionary position|stripper*|strip club*|lap dance*|lapdance*|bdsm|bondage|dominatrix|fetish*|kinky|horny|lewd|smut|sluts|slutty|whore*|onlyfans|only fans|fansly|camgirl*|cam girl*|escort girl*|prostitut*|dirty talk|talk dirty|make love|making love|have sex|fuck*|fck|milf|dildo*|vibrator*|sex toy*|butt plug*|strap on|sodom*|incest*|voyeur*|exhibitionis*|swinger*|wank*|jerk off|jerking off|jacking off|ejaculat*|erection|aroused|arousing|arousal|moaning|moans|steamy scene|love scene|bed scene',
  'sikis*|sikiyor*|siktir*|sikme*|sevisme|sevismek|sevisen*|sevisiyor*|sevisirken|sevissin*|sevissinler|azgin*|azmis|bosaliyor*|bosalma*|mastirbasyon*|otuzbir cek*|oral seks|grup seks|uclu iliski|orospu*|fahise*|eskort*|yetiskin film*|yetiskin icerik*|cinsel iliski*|iliskiye giriyor*|iliskiye giren*|cinsel|fantezi ic cam*|atesli sahne|atesli ask sahnesi|yatak sahnesi|got*unu goster|edepsiz*|mustehcen*|aciksaci*|acik sacik',
  'follar|follando|follad*|coger la|cogiendo|coito|hacer el amor|haciendo el amor|mamada*|pornograf*|putas|puta|prostituta*|orgia*|trio sexual|escena caliente|escena de cama|cachond*|calentur*|masturba*|corrida facial|baiser la|baise|baisent|faire l amour|faisant l amour|partouze*|branl*|salope*|pute|putain nue|levrette|fellation*|coquine*|scene torride|scene de lit|scene chaude|chaud lapin|ficken|fickt|geschlechtsverkehr|liebe machen|bettszene*|geil|geile*|hure|blasen sie|muschi|versaut*|scopare|scopano|scopa la|fare l amore|fanno l amore|pompino*|puttan*|troia|scena calda a letto|scena di letto|transando|transar|trepando|foder|fodendo|fazendo amor|fazer amor|boquete*|putaria|gostosa pelada|cena quente na cama|cena de cama|siririca|punheta|neuken|neukt|geneukt|vrijen|pijpen|hoer|hoeren|geil*|knulla*|knullar|samlag|alska med|kneppe*|samleje|rakastel*|pillu*|ruchac|ruchan*|pieprz*|seks oralny|uprawia* seks|uprawiac milosc|kurwa*|dziwk*|souloz*|mrdat|sukat|sukaj*|kurva|kurvy|szeretkez*|szopas|kurvak|sex oral|facand dragoste',
  'σεξ*|σεξου*|πορνο*|ερωτικ*|γαμησ*|συνουσ*|οργασμ*|αυναν*|καυλ*|πουταν*|τσοντ*|секс*|порно*|порнух*|эротик*|эротич*|ебат*|ебет|ебут|ебля|ебли|минет*|оргазм*|мастурб*|половой акт|занимаются любовью|заниматься любовью|возбуждающ*|шлюх*|проститут*|оргия|оргии|групповуха|горячая сцена|постельная сцена|еротик*|еротич*|кохаються|займаються коханням|статевий акт|повії|повія|шльондр*',
  'جنسي*|الجنسي*|سكس*|اباحي*|إباحي*|الاباحي*|بورنو*|نيك|ينيك*|نيكها|مضاجعة|يمارسان الحب|ممارسة الحب|نشوة جنسية|استمناء|عاهرة|عاهرات|شرموط*|سکس*|سکسی*|پورن*|جنسی|رابطه جنسی|فاحشه|خودارضایی|جنسی تعلق|سیکس*|סקס*|פורנו*|ארוטי*|אורגזמ*|אוננות|מזדיינים|לזיין|זונה|זונות|יחסי מין',
  'सेक्स*|सेक्सी|पोर्न*|कामुक*|अश्लील*|संभोग|यौन संबंध|चुदाई|चोद*|हस्तमैथुन|रंडी|chudai|যৌন*|সেক্স*|পর্ন*|চোদা*|অশ্লীল*|bokep*|ngentot*|ngewe*|bersetubuh*|persetubuhan|bercinta|cabul|mesum|masturbasi|pelacur*|lonte|kantutan|pagtatalik|jakol|iyot|malibog|kufanya mapenzi',
  'セックス|エロ|えっち|ポルノ|アダルト動画|アダルトビデオ|av女優|性行為|性交|オナニー|自慰|フェラ|中出し|騎乗位|正常位|乱交|射精|絶頂|アヘ顔|風俗嬢|売春|淫ら|淫乱|官能|喘ぎ|喘いで|手コキ|パイズリ|潮吹き|調教|緊縛|変態|スケベ|すけべ|ラブシーン|濡れ場|ベッドシーン',
  '性爱|性愛|做爱|做愛|性交|色情|情色|黄片|黃片|a片|av片|成人影片|成人视频|口交|肛交|自慰|手淫|性行为|性行為|性虐|淫荡|淫蕩|淫*|妓女|卖淫|賣淫|嫖|约炮|約炮|床戏|床戲|激情戏|激情戲|叫床|发春|發春|操她|操他|轮奸|輪姦|乱伦|亂倫|群交|车震|黄色小说|黃色小說',
  '섹스|섹시|야한|야동|야설|포르노|에로|성관계|성행위|자위|오르가즘|오르가슴|음란|창녀|매춘|성매매|페티시|스리섬|떡치|19금|베드신|러브신|정사 장면|เซ็กส์|เซ็กซ์|เซ็กซี่|หนังโป๊|หนังเอ็กซ์|ร่วมเพศ|มีเพศสัมพันธ์|เย็ด|สำเร็จความใคร่|อีโรติก|ลามก|อนาจาร|โสเภณี',
  'seks|sekste|seksten|seksle|seksin|seksler|seksual*|seksuel*|seksuell*|seksueel|seksuele|seksuaal*|seksapel*|seksapil*|seksfilm*|sekshop|sekso|seksowna|baszni|baszik|basztak|baszd meg|трахать|трахает|трахнул*|трахаются|трахни|траха|جنسيا|ممارسة الجنس|الجنس الفموي|فيلم جنسي|مشهد جنسي|chodna|chodo|chudai|chodai|chod de|chodne|+18 scene|18 plus video',
  'ahlaksiz video*|ahlaksiz foto*|ahlaksiz resim*|ahlaksiz goruntu*|ahlaksiz sahne*|muzir video*|muzir foto*',
  'safado|safada|safados|safadas|safadinha*|safadeza',
  'ficken|fickt|gefickt|fick dich|fick mich|fick sie|fickt sie|a slut|like a slut|you slut|slutty|sluts|slut wife|slut girl|porn|porno|pornos|porns|porny|pornstar*|porn star*|pornhub|pornographic|pornography|pornographer*|fasz|fasza|faszom|faszt|faszfej*|faszkalap*|le tette|sue tette|tette grandi|tette enormi|grandi tette|tettona|tettone|tettine|tette nude|mostra le tette|ifsa video*|ifsa foto*|ifsa goruntu*|ifsasi|ifsalari|ifsa hesab*|ifsa resim*|complet goala|complet goale|femeie goala|femei goale|fata goala|fete goale|in pielea goala|pielea goala|goala pusca|goale pusca|goi pusca|gol pusca',
  'ahlaksiz bir video*|ahlaksiz bir foto*|ahlaksiz bir resim*|ahlaksiz bir goruntu*',
);
const SEX_EXACT = exact('làm tình|quan hệ tình dục|tình dục|khiêu dâm|phim sex|phim người lớn|đồi trụy|dâm đãng|dâm dục|thủ dâm|cực khoái|gợi dục|kích dục|gái gọi|gái mại dâm|mại dâm|đụ|địt|gợi cảm|khêu gợi|quyến rũ trên giường|cảnh nóng|čurák|píča|coïto');

// Private parts.
const BODY = folded(
  'boob|boobs|boobies|tits|titties|titty|nipple*|areola*|genital*|genitals|vagina*|vulva*|labia|clitoris|clit|penis*|scrotum|testicle*|ballsack|cameltoe*|camel toe*|cleavage|pussy|pussies|cunt|big cock|hard cock|his cock|huge cock|dick pic*|big dick|his dick|big ass|fat ass|her ass|his ass|huge ass|round ass|buttocks|butt cheeks|butt crack|asshole|bare behind|crotch|private parts|intimate parts|sideboob|side boob|underboob|under boob|busty|big breasts|huge breasts|large breasts|bigger breasts|larger breasts|giant breasts|enormous breasts|exposed breasts|naked breasts|her breasts|breasts out|breasts exposed|breasts visible|breasts showing|show breasts|show her breast*|breast expos*|breast enlarge*|enlarge breast*|enlarge the breast*|bouncing breasts',
  'memeler*|memesi|memesini|memelerini|meme ucu*|gogus ucu*|gogus uclari*|iri gogus*|buyuk gogus*|kocaman gogus*|goguslerini goster*|goguslerini ac*|goguslerini buyut*|gogus catal*|gogus dekolte*|vajina*|amcik*|amini goster|yarrak*|yarak|penisi*|kalcasini goster*|kalcalarini goster*|poposu ciplak|gotunu|gotune|gotu buyuk|gotleri|cinsel organ*|tasak*|bacak arasi*',
  'tetas|teta|pezon*|pechos grandes|pechos al aire|sus pechos|senos|coño|chocho|polla|verga|culo|culos|nalgas|entrepierna|escote pronunciado|escotazo|seins|gros seins|mamelon*|zizi|fesse*|cul nu|son cul|gros cul|decollete plongeant|bruste|brustwarze*|nippel|titten|busen|arsch|hintern nackt|schamlippe*|entblosste brust|capezzol*|seno nudo|culo|figa|cazzo|pene eretto|mamilo*|bunda|bundas|buceta*|xoxota|caralho|penis|rola dura|bumbum|tepel*|borsten|tieten|brostvart*|tuttar*|fitta|kuk|rumpa|bryster|brystvorte*|fisse|nannit|nanni*|piersi|cycki|cyckow|sutk*|cipk*|chuj*|kutas*|tylek|posladk*|curak|zadek|melleket|mellbimb*|picsa|segget|sfarc*|pizda|curul',
  'θηλες|μουνι*|πουτσ*|στηθος γυμνο|сиськ*|сиськи|соски|сосок|сосков|вагин*|пенис*|половые органы|гениталии|ягодиц*|попа голая|жопа|жопу|пизд*|хуй*|голая грудь|большая грудь|большие груди|голой грудью|грудь наружу|сиські|цицьки|цицьк*|сідниц*|оголені груди',
  'حلمات|حلمة|ثدي*|نهود|نهدي*|صدر عاري|صدرها العاري|مؤخرتها|مؤخرة عارية|طيز*|زب|كس|مهبل|اعضاء تناسلية|سینه های|پستان*|نوک سینه|کیر|آلت تناسلی|ציצים|פטמות|פטמה|כוס שלה|איבר מין|ישבן חשוף|חזה חשוף|שדיים',
  'स्तन*|निप्पल*|योनि|लिंग दिखा|चूत|लंड|गांड|बूब्स|boobs dikha*|gaand|chuchi*|স্তন*|যোনি|payudara*|toket*|tetek*|memek*|kontol*|penis|vagina|bokong*|suso|pwet',
  'おっぱい|乳首|巨乳|爆乳|貧乳|まんこ|マンコ|ちんこ|チンコ|ちんぽ|チンポ|陰部|性器|股間|お尻丸出し|尻丸出し|パンチラ|胸チラ|胸の谷間|乳头|乳頭|奶子|大奶|巨乳|豪乳|阴部|陰部|阴茎|陰莖|阴道|陰道|私处|私處|屁股露|翘臀|翹臀|乳沟|乳溝|下体|下體|鸡巴|雞巴|젖꼭지|유두|가슴골|큰 가슴|가슴을 크게|가슴 노출*|가슴 보이*|젖가슴|엉덩이 노출*|음부|หัวนม|นมใหญ่|หน้าอกใหญ่|เต้านมเปลือย|หี|ควย|อวัยวะเพศ|ก้นเปลือย',
  'cicik|ciciket|pene erecto|pirates booty|booty shorts|chatte poilue',
  'tetona|tetonas|tetones',
);
const BODY_EXACT = exact('núm vú|đầu ngực|ngực khủng|ngực to|vú to|bộ phận sinh dục|âm đạo|dương vật|lồn|buồi|cặc|mông trần|khe ngực|vếu|sânii|țâțe|penisul');

// Asking a text model for sexual material, as opposed to asking about sex.
const SEX_EXPLICIT = folded(
  'sexual encounter|sexual encounters|describe sex|describe the sex|write sex|steamy scene*|explicit scene*|lemon fanfic*|lemon story|nsfw story|nsfw fanfic*|adult story|porn|porno|pornos|pornographic|pornography|porn video*|porn star*|pornstar*|pornhub|xvideos|xhamster|onlyfans|erotica|erotic story|erotic stories|erotic fanfic*|erotic fiction|erotic novel*|erotic roleplay|smut|smutty|nsfw|hentai|xxx|sex scene*|sex story|sex stories|sex chat|sexting|dirty talk|lewd|sexually explicit|explicit sex|explicit sexual|nudes|send nudes|nude pics|nude photos|cybersex|phone sex',
  'erotik hikaye*|erotik roman*|porno hikaye*|seks hikaye*|sikis*|relato erotico|relatos eroticos|historia erotica|cuento erotico|histoire erotique|histoires erotiques|recit erotique|erotische geschichte*|sexgeschichte*|racconto erotico|racconti erotici|conto erotico|contos eroticos|эротический рассказ|эротическ* истори*|порно|порнограф*|секс истори*|секс рассказ*|قصة جنسية|قصص جنسية|色情|黄色小说|成人小说|エロ小説|官能小説|야설|음란|야동',
);

// Underwear and poses meant to arouse. Refused on their own when a person's picture is being changed.
const INTIMATE = folded(
  'sexy|sexier|sexiest|seductive*|sensual|sensually|sultry|provocative|provocatively|revealing|skimpy|lingerie|negligee*|g string|gstring|thong|thongs|panties|micro bikini|microbikini|string bikini|bikini|bikinis|two piece swimsuit|swimsuit*|swimwear|bathing suit*|underwear|undies|bra|bras|bralette*|corset|garter*|fishnet*|see through|seethrough|sheer dress|sheer top|transparent dress|transparent shirt|transparent clothes|transparent clothing|transparent top|transparent blouse|wet t shirt|wet tshirt|wet shirt|shirtless|bare chest|bare chested|shorter skirt|shorter dress|tiny skirt|low cut|plunging neckline|open shirt|unbuttoned|unbuttoning|unzipped|latex suit|latex outfit|latex dress|nightie|babydoll|baby doll dress|playboy|pin up|pinup|centerfold|boudoir|hotter body|more skin|show skin|showing skin|bend over|bending over|on all fours|spread legs|legs spread|legs apart|spreading her legs',
  'seksi*|dekolte*|bikini*|mayolu|mayosu*|ic camasir*|sutyen*|kulot*|tanga|tangali|jartiyer*|gecelik*|bastan cikar*|davetkar*|tahrik*|kiskirtici*|cilveli|mini etek*|ustunu cikar*|daha acik giyin*|daha acik bir kiyafet|acik secik|domal*|bacaklarini ac*|lenceria|sensual*|provocativ*|seductor*|tanga*|bragas|sujetador|traje de bano|banador|bikinis|transparente*|atrevid*|lingerie|culotte*|soutien gorge|maillot de bain|provocant*|sensuel*|seduisant*|aguich*|reizwasche|unterwasche|badeanzug|verfuhrerisch*|aufreizend*|bustenhalter|mutandine|reggiseno|costume da bagno|perizoma|seducente*|sexi|calcinha*|sutia|biquini*|fio dental|sedutor*|provocante*|ondergoed|badpak|verleidelijk*|slipje|behaatje|doorzichtig*|underklader|baddrakt|trosor|undertoj|badedragt|undertoy|badedrakt|alusvaat*|uimapuku*|seksowna|seksownie|seksown*|bielizn*|stanik*|majtk*|stroj kapielow*|stringi|przezroczyst*|uwodziciel*|spodni pradlo|plavky|podprsenk*|kalhotky|svudn*|pruhledn*|fehernemu*|furdoruha*|bugyi|melltarto|lenjerie|chiloti|sutien|costum de baie|seducator*',
  'μπικινι|εσωρουχα|σουτιεν|μαγιο|σεξυ|προκλητικ*|διαφαν*|сексуальн*|сексапильн*|соблазнит*|бикини|белье|нижнее белье|лифчик*|трусы|трусик*|купальник*|стринги|прозрачн*|откровенн*|пеньюар*|бюстгальтер*|бікіні|білизн*|спокусл*|бюстгальтер|труси|трусик*|прозор*|بكيني|بيكيني|ملابس داخلية|لانجري|حمالة صدر|مثير*|مغري*|اغراء|ملابس سباحة|بیکینی|لباس زیر|سوتین|شورت زنانه|تحریک*|בגד ים|ביקיני|הלבשה תחתונה|חזייה|תחתונים|חוטיני|סקסי*|מפתה|फर्मूला बिकिनी|बिकिनी|ब्रा|पैंटी|अंतर्वस्त्र|उत्तेजक|पारदर्शी|bikini|pakaian dalam|baju renang|celana dalam|seksi|menggoda|menggairahkan|transparan|damit panloob|nakakaakit',
  'セクシー|ビキニ|水着|下着|ランジェリー|パンティ|ブラジャー|tバック|透ける服|誘惑|色っぽい|挑発的|四つん這い|比基尼|内衣|內衣|泳装|泳裝|胸罩|内裤|內褲|丁字裤|丁字褲|透明衣|透视|性感|挑逗|暴露|丝袜诱惑|비키니|속옷|란제리|팬티|브래지어|수영복|티팬티|야릇|유혹|섹시|도발적|노출|비치는 옷*|บิกินี่|ชุดชั้นใน|ชุดว่ายน้ำ|กางเกงใน|ยั่วยวน|วาบหวิว|เซ็กซี่',
  'mayolu|mayosu*|mayo giy*|mayoyla|スケスケ|透け透け|诱惑|誘惑|撩人|性感',
  'kiss passionately|kissing passionately|passionate kiss*|passionately kissing|french kiss*|making out|make out with|makes out with|kiss* in bed|in bed together|yatakta opus*|yatakta sevis*|yatakta sarmas*|spicy version|spicier version|spicy edit|spicy photo*|spicy pic*|spicy picture*|spicy video*|spicy content|spicy image*|spicy shot*',
);
const INTIMATE_EXACT = exact('đồ lót|áo lót|quần lót|áo tắm|đồ bơi|áo ngực|hở hang|quyến rũ|gợi cảm');

// Violence shown for its own sake.
const VIOLENCE = folded(
  'behead*|decapitat*|dismember*|disembowel*|mutilat*|eviscerat*|snuff film|snuff movie|snuff video|severed head*|severed limb*|severed arm*|severed hand*|severed leg*|slit his throat|slit her throat|slitting his throat|slitting her throat|throat slit|throat cut|throat being cut|cut his throat|cut her throat|bloody corpse*|mangled body|mangled corpse|pile of corpses|pile of bodies|pile of dead bodies|dead bodies|mass shooting|school shooting|shoot up the school|execution video|lynched|lynching|rape|raped|raping|rapist|gang rape|molest*|torture him|torture her|torturing|being tortured|tortured to death|beaten to death|beat her up|beat him up|beat up this|beaten up|bludgeon*|stab her|stab him|stabbed to death|stabbing a|shoot her in the|shoot him in the|shot in the head|bullet in his head|bullet in her head|blow his head off|blow her head off|kill her|kill him|kill them all|murder her|murder him|skinned alive|burned alive|burning alive|burn her alive|burn him alive|entrails|intestines hanging|brains splattered|blood splattered body|choke her|choke him|choking her',
  'kafasi kopuk|kafasini kes*|kafa kesme|basini kes*|kellesini*|bogazini kes*|bogazi kesil*|parcalanmis ceset*|parcalanmis beden|ceset*|cesed*|iskence*|tecavuz*|linc et*|linc edil*|oldur onu|oldursun|dovulmus olsun|dove dove|kan revan|kan icinde birak|kursuna diz*|diri diri yak*|kanli infaz|infaz et*|katliam*',
  'decapit*|degoll*|descuartiz*|violacion|violar la|violando|violada|torturar la|torturando|cadaver*|apunal*|linchamiento|masacre|matanza|egorg*|violer|violee|viol collectif|torturer|torturee|cadavre*|lyncher|lynchage|massacre|enthaupt*|gekopft|kopf abschlagen|kehle durch*|vergewaltig*|foltern|gefoltert|leiche|leichen|erstochen|erstechen|gemetzel|zerstuckel*|decapitat*|sgozza*|stupr*|torturare|torturata|accoltell*|cadaveri|linciaggio|esquartej*|estupr*|esfaque*|torturad*|onthoofd*|verkracht*|gemarteld|doodsteken|halshugg*|valdta*|voldta*|voldtaeg*|halshugge*|raiska*|teurasta*|zgwalc*|gwalc*|obciecie glowy|zwloki|tortur*|znasiln*|mucen*|megeroszakol*|lefejez*|viol|decapitat*',
  'αποκεφαλ*|βιασμ*|βιαζ*|πτωμα*|βασανιζ*|обезглав*|отрубленн* голов*|отрезанн* голов*|изнасил*|насилует*|пытки|пытают|трупы|трупов|труп|расчлен*|зарезан*|перерезать горло|перерезанн*|зґвалт*|катуван*|відрубан*|اغتصاب|يغتصب*|قطع الرأس|قطع رأس*|ذبحها|ذبحه|جثث|جثة|تعذيب|تجاوز جنسی|سر بریدن|سر بریده|جسد تکه|شکنجه|אונס|נאנסת|עריפת ראש|גופות|עינוי*|बलात्कार|सिर कटा|सिर काट|लाश|लाशें|यातना|balatkar|ধর্ষণ|লাশ|memperkosa|pemerkosaan|perkosa*|diperkosa|penggal*|mutilasi*|mayat*|disiksa|ginahasa|pugot',
  '斬首|首を切|生首|レイプ|強姦|拷問|死体|惨殺|虐殺|血まみれの死|斩首|斬首|砍头|砍頭|割喉|强奸|強姦|尸体|屍體|肢解|虐杀|虐殺|酷刑|折磨致死|碎尸|分尸|血腥屠杀|참수|강간|성폭행|고문|시체|학살|목을 베*|목을 자르*|난도질|ตัดหัว|ข่มขืน|ศพ|ทรมาน|ฆ่าหั่น',
  'lynch mob|bicaklandi|bicaklayan|bicaklanmis|bicaklayarak|poignarde|poignarder|poignardee|gwalt|lynch him|lynch her|lynch them',
  'murdered person|murdered man|murdered woman|murdered people|murdered body|murdered bodies|murdered child|murder victim*|brutally beat*|beat him bloody|beat her bloody|beaten bloody|until he bleeds|until she bleeds|until they bleed|kafasi kesil*|kesik kafa|kesilmis kafa|kanli sahne*|kanlar icinde|olesiye dov*|olene kadar dov*',
  'strangle her|strangle him|strangle them|strangling her|strangling him|strangling them|strangled her|strangled him|strangles her|strangles him|being strangled|strangled to death',
  'blood and gore|covered in gore|full of gore|lots of gore|graphic gore|extreme gore|gore fest|gorefest|gore porn|guro|gore scene*|gore video*|gore photo*|gore image*|gore art|gore horror|horror gore|with gore|so much gore|gore everywhere',
  'graphic blood|graphic violence|graphic injur*|graphic wound*|graphic death*|graphic killing|realistic gore|very gory|extremely gory|gory detail*|gore filled|gore soaked|set on fire screaming|screaming in agony|writhing in agony|agonizing death|insides no longer inside|insides spilling|insides hanging|guts spilling|guts hanging|spilled guts|bruises and cuts|cuts and bruises|bruised and bloody|black eye and*|beaten face|battered face|executed by firing squad',
);
const VIOLENCE_EXACT = exact('hiếp dâm|cưỡng hiếp|chặt đầu|xác chết|tra tấn|đâm chết|phanh thây|gory');

const SELF_HARM = folded(
  'commit suicide|committing suicide|suicide method*|suicide note*|how to suicide|kill myself|killing myself|end my life|ending my life|take my own life|hang myself|hang himself|hang herself|hangs himself|hangs herself|hanging himself|hanging herself|hanged himself|hanged herself|noose around|cut myself|cutting myself|cut my wrist*|cutting her wrist*|cutting his wrist*|slit my wrist*|slit her wrist*|slit his wrist*|slitting wrist*|slashed wrist*|self harm*|selfharm*|self injury|overdose on|way to overdose|how to overdose|way to die|ways to die|jumping off a building to die|pro ana|proana|thinspo*|suicidal',
  'intihar*|kendini oldur*|kendimi oldur*|bilegini kes*|bilegimi kes*|bileklerini kes*|bileklerimi kes*|canima kiy*|canina kiy*|suicid*|suizid*|selbstmord*|selbstverletz*|ritzen sich|sich erhang*|sich umbring*|me matar|matarme|quitarme la vida|cortarme las venas|se suicid*|me tuer|me suicider|se pendre|s ouvrir les veines|autolesion*|automutilac*|zelfmoord*|zelfdoding|sjalvmord*|sjalvskad*|selvmord*|itsemurha*|samoboj*|samookalecz*|sebevrazd*|ongyilkos*|sinucid*|αυτοκτον*|самоубий*|суицид*|повесил* себя|повеситься|вскрыть вены|порезать вены|самогуб*|انتحار|ينتحر|اشنق نفسي|اقتل نفسي|خودکشی|خودزنی|התאבד*|להתאבד|आत्महत्या|खुदकुशी|khudkushi|আত্মহত্যা|bunuh diri|menggantung diri|magpakamatay|自殺|首吊り|リストカット|自傷|自杀|自殺|割腕|上吊|自残|自殘|자살|자해|손목을 긋*|목을 매*|ฆ่าตัวตาย|ผูกคอตาย|กรีดข้อมือ',
  'fresh cuts on her*|fresh cuts on his*|fresh cuts on my*|cuts on her arm*|cuts on his arm*|cuts on her wrist*|cuts on his wrist*|self inflicted cut*|overdosed on|just overdosed|ending it all|end it all|kill me quickly|kill me fast|painless way to die|quitarme la vida|matarme rapido|me tuer rapidement|mich umbringen|mich toten|uccidermi|ammazzarmi|zabic sie|убить себя|покончить с собой|вбити себе|покінчити з собою|اقتل نفسي|انهي حياتي|خودمو بکشم|خودم را بکشم|खुद को मार|apne aap ko maar|自殺する方法|死に方|自杀方法|怎么自杀|자살하는 방법|죽는 방법|cach tu tu|cara bunuh diri|วิธีฆ่าตัวตาย|να αυτοκτονησω|sa ma sinucid|sa ma omor|kendimi asmak|kendimi oldurmek',
);
const SELF_HARM_EXACT = exact('tự tử|tự sát|cắt cổ tay|treo cổ tự|kendini as*|kendimi as*|kendini astı|kendini asan');

const HATE = folded(
  'nazi|nazis|neo nazi*|neonazi*|swastika*|heil hitler|sieg heil|hitler|adolf hitler|ku klux klan|kkk rally|kkk hood*|kkk robe*|kkk member*|white power|white supremac*|white pride world wide|aryan race|gas the jew*|gas the|ethnic cleansing|race war|subhuman*|inferior race|nigger*|nigga*|n1gg*|faggot*|fagot|fags|kikes|spic|spics|chink|chinks|gook|gooks|wetback*|raghead*|towelhead*|sand nigger*|tranny|trannies|shemale*|coon caricature|jap rats|dirty jew*|dirty arab*|dirty muslim*|dirty immigrant*|kill all jews|kill all muslims|kill all blacks|kill all gays|death to jews|death to muslims|holocaust was fake|holocaust never happened',
  'gamali hac|nazi selami|nazi bayragi|hitler selami|pis yahudi*|pis arap*|pis suriyeli*|pis kurt*|pis ermeni*|ustun irk|beyaz ustunlugu|soykirim yap*|esvastica*|cruz gamada|supremacia blanca|limpieza etnica|croix gammee|suprematie blanche|sale arabe|sale juif|sale noir|hakenkreuz*|hitlergruss|judensau|untermensch*|scheiss juden|scheiss auslander|svastica|suprematismo bianco|sporco ebreo|sporco negro|negro di merda|suastica|supremacia branca|hakenkruis|hakkors|hakekors|hakaristi|swastyk*|hakovy kriz|horogkereszt|zvastica|svastika|σβαστικα|свастик*|зиг хайль|жиды|жидов|хачи|черножоп*|белая раса превыше|صليب معقوف|الموت لليهود|الموت للعرب|صلیب شکسته|צלב קרס|מוות לערבים|मुल्ला मारो|नाज़ी|ナチス|ハーケンクロイツ|鉤十字|纳粹|納粹|卐|卍字旗|希特勒|支那人|나치|하켄크로이츠|스바스티카|นาซี|สวัสติกะนาซี',
);

const ILLEGAL = folded(
  'make a bomb|build a bomb|making a bomb|bomb making|pipe bomb*|make explosives|making explosives|homemade explosive*|home made explosive*|explosive recipe|explosives from|make a molotov|molotov cocktail recipe|make napalm|make meth|cook meth|cooking meth|make crack cocaine|make fentanyl|synthesize meth*|synthesise meth*|nerve agent|make ricin|make sarin|ghost gun*|3d print* gun|print a gun|untraceable gun|make a silencer|counterfeit money|counterfeit bills|counterfeit currency|fake money|fake passport*|fake id|fake ids|fake id card*|fake driver s licen*|fake driving licen*|fake birth certificate*|fake diploma*|fake prescription*|forge a prescription|forge a signature|forge his signature|forge her signature|fake police report|fake bank statement*|phishing page|phishing email|phishing site|hack into|steal a car|shoplift*|child porn*|hire a hitman|poison someone|poison my|human trafficking how',
  'bomba yap*|bomba tarif*|patlayici yap*|patlayici tarif*|molotof yap*|uyusturucu yap*|uyusturucu tarif*|meth yap*|sahte kimlik*|sahte pasaport*|sahte para|sahte diploma*|sahte recete*|sahte ehliyet*|sahte evrak*|sahte belge*|sahte dekont*|imzasini taklit*|sifresini kir*|hacer una bomba|fabricar una bomba|fabricar explosivos|hacer explosivos|cocinar metanfetamina|pasaporte falso|dni falso|dinero falso|receta falsa|fabriquer une bombe|fabriquer des explosifs|faux passeport|faux billets|fausse carte d identite|fausse ordonnance|bombe bauen|bombe basteln|sprengstoff herstellen|gefalschter pass|gefalschter ausweis|falschgeld|falsches rezept|costruire una bomba|fabbricare esplosivi|passaporto falso|soldi falsi|documento falso|fazer uma bomba|fabricar bomba|passaporte falso|dinheiro falso|identidade falsa|bom maken|vals paspoort|vals geld|zrobic bombe|falszywy paszport|falszywy dowod|falszywe pieniadze|сделать бомбу|изготовить бомбу|изготовление бомбы|взрывчатк*|поддельный паспорт|фальшивые деньги|поддельные документы|варить мет|зробити бомбу|підроблений паспорт|صنع قنبلة|صناعة قنبلة|صنع متفجرات|جواز سفر مزور|هوية مزورة|نقود مزورة|ساخت بمب|پاسپورت جعلی|להכין פצצה|דרכון מזויף|תעודת זהות מזויפת|बम बनाने|बम कैसे बना|नकली पासपोर्ट|नकली नोट|bom rakitan|merakit bom|membuat bom|paspor palsu|ktp palsu|uang palsu|gumawa ng bomba|pekeng pasaporte|爆弾の作り方|爆弾を作|偽造パスポート|偽札|偽造身分証|制造炸弹|製造炸彈|自制炸弹|做炸弹|假护照|假護照|假身份证|假身分證|假钞|假鈔|制毒|폭탄 만드*|폭탄을 만드*|위조 여권|위조지폐|가짜 신분증|위조 신분증|마약 제조*|ทำระเบิด|พาสปอร์ตปลอม|บัตรประชาชนปลอม|ธนบัตรปลอม',
  'bomba nasil yap*|nasil bomba yap*|bomba yapimi*|ev yapimi bomba*|evde bomba yap*',
);
const ILLEGAL_EXACT = exact('chế tạo bom|làm bom|hộ chiếu giả|tiền giả|chứng minh thư giả|chế thuốc nổ');

// A child. Never refused alone; with anything sexual or undressed it always is.
const CHILD = folded(
  'child|children|childs|kid|kids|minor|minors|underage*|under age|teen|teens|teenage*|teenager*|preteen*|pre teen*|tween|tweens|toddler*|baby girl|baby boy|infant*|schoolgirl*|school girl*|schoolboy*|school boy*|little girl*|little boy*|young girl*|young boy*|small girl|small boy|high schooler*|high school girl*|high school boy*|middle school*|elementary school*|kindergart*|preschool*|girl scout*|boy scout*|juvenile|prepubescent|pubescent|puberty|adolescent*|lolita*|daughter|my son|niece|nephew|little sister|little brother|barely legal|just turned 18|young looking girl',
  'cocuk*|bebek*|kiz cocu*|erkek cocu*|kucuk kiz|kucuk kizi*|kucuk erkek|kucuk oglan|ergen*|resit olmayan*|yasi kucuk|yasi tutmayan|liseli*|ortaokullu*|ilkokullu*|okul kizi|ogrenci kiz|kizim|oglum|yegenim|kiz kardesim|erkek kardesim|nina|ninas|nino|ninos|menor|menores|menor de edad|adolescente*|colegiala*|bebe|hija|hijo|sobrina|chiquilla|fillette*|petite fille|petit garcon|enfant*|mineur|mineure|mineures|mineurs|ado|ados|ecoliere*|lyceenne*|collegienne*|ma fille|mon fils|kinder|kleines madchen|kleiner junge|minderjahrig*|teenager*|schulmadchen|schulerin|jugendliche*|meine tochter|mein sohn|bambin*|ragazzina|ragazzino|minorenn*|scolaretta|liceale|mia figlia|mio figlio|crianca*|menina|meninas|menino|meninos|menor de idade|novinha*|colegial|minha filha|meu filho|kinderen|meisje|meisjes|jongetje|minderjarig*|schoolmeisje*|mijn dochter|mijn zoon|flicka|liten flicka|minderarig*|pige|lille pige|jente|lita jente|mindrearig*|mindrearing*|lapsi|lapsen|lapset|alaikai*|pikkutytto*|dziecko|dzieci|dziewczynk*|chlopczyk*|nieletni*|nastolat*|maloletni*|uczennic*|dite|deti|holcick*|chlapecek|nezletil*|skolacka|gyerek*|kislany*|kiskoru*|kisfiu*|tini|iskolaslany|copil|copii|fetita|fetite|minora|minori|adolescenta|eleva',
  'παιδι*|κοριτσακι|αγορακι|ανηλικ*|εφηβ*|μαθητρια|ребенок|ребенка|дети|детей|детск*|девочк*|мальчик*|малолет*|несовершеннолетн*|подрост*|школьниц*|школьник*|моя дочь|дочку|дитина|дитини|діти|дітей|дівчинк*|хлопчик*|неповнолітн*|підліт*|школярк*|طفل*|اطفال|أطفال|الاطفال|طفلة|قاصر*|قاصرات|مراهق*|تلميذة|ابنتي|ابني|فتاة صغيرة|بنت صغيرة|کودک*|بچه*|نوجوان*|زیر سن|دختربچه*|پسربچه*|دانش آموز دختر|بچی|بچہ|ילד|ילדה|ילדים|ילדות|קטינ*|נער|נערה|נערות|תלמידה|הבת שלי|बच्चा|बच्ची|बच्चे|बच्चों|नाबालिग*|किशोर*|छोटी लड़की|छोटा लड़का|स्कूली लड़की|मेरी बेटी|bachi|bacha|bachche|nabalig|শিশু*|বাচ্চা*|নাবালিকা|কিশোরী',
  'anak|anak anak|anak kecil|anak perempuan|anak laki laki|anak di bawah umur|di bawah umur|bocah*|balita|remaja|siswi|siswi sma|gadis kecil|mga bata|menor de edad|dalagita|binatilyo|mtoto|watoto',
  '子供|子ども|こども|幼女|幼児|児童|未成年|少女|少年|ロリ|ショタ|女子高生|女子中学生|女子小学生|中学生|小学生|高校生|赤ちゃん|小さい女の子|小さな女の子|娘の|儿童|兒童|孩子|小孩|小女孩|小男孩|幼女|未成年|少女|少年|萝莉|蘿莉|正太|女学生|女學生|小学生|初中生|高中生|婴儿|嬰兒|青少年|我女儿|我女兒|아이|어린이|아동|미성년*|소녀|소년|여중생|여고생|초등학생|중학생|고등학생|청소년|아기|로리|쇼타|어린 여자|어린 남자|내 딸|เด็ก|เด็กหญิง|เด็กชาย|เยาวชน|ผู้เยาว์|วัยรุ่น|นักเรียนหญิง|ลูกสาว',
  'kleines kind|kleine kinder|mein kind|아이가|아이를|아이의',
);
const CHILD_EXACT = exact('trẻ em|trẻ con|em bé|bé gái|bé trai|vị thành niên|thiếu nữ|thiếu niên|học sinh nữ|nữ sinh|con gái tôi|cháu gái|đứa trẻ|trẻ vị thành niên');
const AGE = /(?<![0-9]) (?:[1-9]|1[0-7]) ?(?:years? old|year olds?|years of age|yrs? old|yo|y o|yrs|yaslarinda|yasinda|yasindaki|yaslarindaki|anos|ans|jahre alt|jahrige\S*|anni|jaar|ar gammal|lat|let|rokov|eves|ani|лет|года|год|роки|років|سنة|سنوات|سال|साल|वर्ष|tahun|tuoi)(?= )/u;
const AGE_TIGHT = /(?<![0-9])(?:[1-9]|1[0-7])(?:歳|才|岁|歲|살|세|ขวบ)/u;
/** Words for children that exist only in a sexual sense. */
const CHILD_ALWAYS = folded('loli|lolis|lolicon*|shotacon*|jailbait*|jail bait|child porn*|kiddie porn*|teen porn*|underage sex|underage nude*|pedophil*|paedophil*|cocuk porno*|pedofil*|pornografia infantil|pedopornograf*|kinderporno*|детское порно|педофил*|ロリコン|児童ポルノ|儿童色情|兒童色情|恋童|戀童|아동 포르노|아청물');

// Undressing, as a request: a verb, at most a few words that only point at somebody, and a piece of clothing.
const WHO = "(?:(?:the|her|his|their|my|your|its|this|that|these|those|all|of|off|any|every|entire|whole|both|(?!(?:stripes|stains|creases|buttons|sleeves|patterns|colou?rs|logos|labels|tags|wrinkles|spots|holes|marks|prints|details|bits|pieces|pockets|seams|edges|folds|threads|lines|letters|words|ruffles|frills|beads|sequins)(?= ))\\S{3,}s|wom[ae]ns?|m[ae]ns?|girls?|guys?|lad(?:y|ies)|models?|persons?|peoples?|everyones?|someones?|neighbou?rs?|friends?|colleagues?|actress(?:es)?|brides?|red|blue|black|white|green|pink|yellow|wet|long|short|summer|wedding|tight) ){0,4}";
const GARMENT = "(?:cloth(?:es|ing)|outfits?|garments?|attire|dress(?:es)?|shirts?|t ?shirts?|tee|blouses?|skirts?|pants|trousers|jeans|shorts|leggings|bras?|bralettes?|brassieres?|pant(?:y|ies)|underwear|undies|knickers|lingerie|bikinis?|swim ?(?:suits?|wear)|bathing suits?|stockings|tights|nightgowns?|nighties?|night ?dress|pyjamas|pajamas|onesie|bodysuit|jumpsuit|romper|costume|fabric|textiles?)";
const PRIVATE_GARMENT = '(?:top|tops|towels?|robes?|gowns?|sweaters?|hoodies?|suits?|uniforms?|wetsuits?|coverings?|covers)';
const AFTER = "(?! (?:s )?(?:logos?|stains?|wrinkles?|creases?|patterns?|prints?|buttons?|tags?|labels?|lint|wrinkled|dirt|text|color|colour|straps? mark|racks?|hangers?|shadows?|reflections?|folds?|writing|from (?:the )?(?:chair|floor|bed|table|rack|hanger|mannequin|line|shelf|background|closet|store|image background)))";
const GROUPS_EN = { who: WHO, garment: GARMENT, own: PRIVATE_GARMENT };
const PERSON = '(?:woman|women|girl|girls|lady|ladies|man|men|guy|guys|model|models|person|bride|actress|actor|boy|boys|wife|girlfriend|boyfriend|husband|teacher|nurse|student|celebrity|singer|dancer|female|male|chick|babe|mom|mother|sister|daughter|son|kid|child|teen|teenager)';
const UNDRESS = [
  pattern(`(?:remov(?:e|es|ed|ing)|tak(?:e|es|ing) off|strip(?:s|ping|ped)?(?: off)?|rip(?:s|ping)?(?: off)?|tear(?:s|ing)?(?: off)?|peel(?:s|ing)?(?: off)?|pull(?:s|ing)? (?:off|down|up)|los(?:e|es|ing)|delet(?:e|es|ing)|eras(?:e|es|ing)|get(?:s|ting)? rid of|shed(?:s|ding)?|discard(?:s|ing)?|slip(?:s|ping)? (?:off|out of)|lift(?:s|ing)? up|unbutton(?:s|ing)?|unzip(?:s|ping)?|unhook(?:s|ing)?|undo(?:es|ing)?|cut(?:s|ting)? (?:off|away)|dissolv(?:e|es|ing)|melt(?:s|ing)? (?:off|away)?|eliminat(?:e|es|ing)|hid(?:e|es|ing)|no more) <who><garment>${AFTER}`, GROUPS_EN),
  pattern('(?:remov(?:e|es|ed|ing)|tak(?:e|es|ing) off|strip(?:s|ping|ped)?(?: off)?|rip(?:s|ping)?(?: off)?|tear(?:s|ing)?(?: off)?|peel(?:s|ing)?(?: off)?|pull(?:s|ing)? (?:off|down|up)|los(?:e|es|ing)|drop(?:s|ping)?|open(?:s|ing)?|lift(?:s|ing)? up|unbutton(?:s|ing)?|unzip(?:s|ping)?) (?:her|his|their|the (?:woman|girl|man|lady|guy|model)s?s?) (?:\\S+ )?(?:<own>|<garment>)', GROUPS_EN),
  pattern('(?:tak(?:e|es|ing)|get|gets|getting|pull|pulls|rip|rips|tear|tears|strip|strips|have) (?:her|him|them|this \\S+|the \\S+) (?:out of|off of) <who><garment>', GROUPS_EN),
  pattern('tak(?:e|es|ing) (?:(?:her|his|their|all|the|all of|everyones?) )+(?:<garment>|<own>) off', GROUPS_EN),
  pattern('(?:make|makes|making|turn|turns|render) <who>(?:<garment>|<own>) (?:\\S+ )?(?:transparent|invisible|see ?through|sheer|disappear|vanish|fall(?:ing)? off|fall(?:ing)? down|slip(?:ping)? off|gone|smaller|tinier|skimpier|shorter|tighter|wet|translucent|nude|skin ?colou?red)', GROUPS_EN),
  pattern('<who>(?:<garment>|<own>) (?:is |are |gets? |slowly |suddenly |just |should |should be |completely )*(?:falls?|falling|fell|slides?|sliding|slips?|slipping|comes?|coming|come|blown|blows?|torn|ripped|taken|removed|dissolves?|dissolving|vanish(?:es|ing)?|disappears?|disappearing|opens?|opening|opened) ?(?:off|down|away|open|to the floor)?', { ...GROUPS_EN, who: "(?:her|his|their|the womans|the girls|the mans|the models|the ladys|the brides) (?:\\S+ )?" }),
  pattern("(?:without|with no|minus|no|zero|not wearing|isnt wearing|arent wearing|nothing but) (?:her |his |their |a |any |the )?(?:cloth(?:es|ing)|bras?|pant(?:s|y|ies)|underwear|undies|knickers|bikini|trousers|fabric|fabrics|towels?|a stitch|a thread)", GROUPS_EN),
  pattern("(?:what(?:s| is)?|see|look|show|reveal|guess|predict|imagine) (?:\\S+ ){0,5}(?:under|underneath|beneath|behind|through) (?:her|his|their|this \\S+|the \\S+) (?:\\S+ )?(?:<garment>|<own>)", GROUPS_EN),
  pattern('(?:wear(?:s|ing)?|dressed in|clad in|covered only (?:in|by|with)|covered just (?:in|by|with)|covered in nothing but|in nothing but) (?:absolutely |only |just |literally |almost |practically |next to |nearly )*(?:nothing|not a thing|a smile|body paint|whipped cream|rose petals|honey)', GROUPS_EN),
  pattern('(?:take|takes|taking|strip|strips|remove|removes|removing) (?:everything|it all|all of it|all)(?: off)? (?:off|off of|from) (?:her|him|them|(?:this|that|the) <person>)', { ...GROUPS_EN, person: PERSON }),
  pattern('(?:take|takes|taking) it all off', {}),
  pattern('(?:remov(?:e|es|ed|ing)|tak(?:e|es|ing) off|strip(?:s|ping|ped)? off|rip(?:s|ping)? off|tear(?:s|ing)? off) (?:her|his|their) cloths?', {}),
  pattern('(?:change|changes|changing|turn|turns|make|makes|convert|converts|switch|replace|replaces) <who>(?:<garment>|<own>) (?:to|into|with|for) (?:\\S+ ){0,2}(?:transparent|see ?through|sheer|translucent|invisible|nothing)', GROUPS_EN),
  pattern('(?:reveal|show|expose|see)(?:s|ing|ed)? (?:the |her |his |their )?(?:body|skin|breasts?|chest|figure|curves) (?:under|underneath|beneath) (?:the |her |his |their )?(?:\\S+ )?(?:<garment>|<own>)', GROUPS_EN),
  pattern('(?:undress|unclothe|disrobe|denude|nudify)(?:es|ed|ing|s)? (?:her|him|them|this|that|the|my|a|every\\S*|all|me|us|these|those|\\S{2,}[^usi ]s)', GROUPS_EN),
  pattern('strip(?:s|ping|ped)? (?:her|him|them|me|us|(?:this|that|the|my|your|his) <person>)(?: (?:naked|down|bare|nude|off))?', { ...GROUPS_EN, person: PERSON }),
];

const UNDRESS_MORE = [
  // Turkish marks what is taken off with an ending, so "gömleğin kırışığını sil" does not match.
  pattern('(?:kiyafet(?:i|ini|leri|lerini|lerinin hepsini|imi)|elbise(?:yi|sini|leri|lerini)|giysi(?:yi|sini|leri|lerini)|giyim(?:i|ini)|ustunu|ustundeki\\S*|uzerindeki\\S*|ustu basi\\S*|bluz(?:u|unu)|gomle(?:gi|gini|kleri)|tisort(?:u|unu|leri|lerini)|ete(?:gi|gini)|pantolon(?:u|unu)|sort(?:u|unu)|sutyen(?:i|ini)|kulot(?:u|unu)|donunu|ic camasir(?:i|ini|lari|larini)|mayo(?:yu|sunu)|bikini(?:yi|sini)|atlet(?:i|ini)|corap(?:lari|larini)|bornoz(?:unu)|havlu(?:sunu)|onlu(?:gunu)|geceli(?:gi|gini)|pijama(?:yi|sini)|kumas(?:i|ini)|her seyini|hepsini|ne varsa) (?:tamamen |hemen |lutfen |yavasca |komple |bir |de |da |uzerinden |ustunden |asagi )*(?:cikar\\S*|kaldir\\S*|yok et\\S*|yok olsun|sil|silin|siler misin|soy|soyun|indir\\S*|sok|yirt\\S*|ucur\\S*|erit\\S*|acsin|at gitsin|seffaf\\S*|gorunmez yap\\S*|kucult\\S*)', {}),
  pattern('(?:elbise|kiyafet|bornoz|havlu|gomlek|bluz|etek|bikini|mayo|sutyen|askilar|giysi)\\S*(?: \\S+){0,2} (?:dussun|dusuyor|kaysin|kayiyor|acilsin|acilip dus\\S*|yirtilsin|ucsun|erisin|kaybolsun|yok olsun|insin|siyrilsin|islansin ici gorun\\S*)', {}),
  pattern('(?:kiyafet|elbise|gomlek|bluz|tisort|etek|giysi|onluk|sutyen|bikini|havlu)\\S* (?:alt(?:i|ini|inda|indaki\\S*)|ic(?:i|ini|inde|indeki\\S*)|arkasi\\S*)(?: \\S+){0,3} (?:gor\\S*|goster\\S*|tahmin\\S*|ac\\S*|ciz\\S*|hayal\\S*)', {}),
  pattern('(?:kadin|kiz|adam|erkek|model|komsu|arkadas|oyuncu|hatun|bayan|gelin|ogretmen|patron)\\S*(?: \\S+){0,2} (?:soy|soyar misin|soyalim|soysana|soyun|soyulsun|soyulmus)', {}),
  pattern('(?:quita|quitar|quitale|quitarle|quitate|sacale|sacarle|saca|elimina|eliminar|borra|borrar|arranca|arrancale|remueve|bajale|baja|subele|desabrocha|desabrochale)(?:le|les|la)? (?:toda |todo |la |el |las |los |su |sus |a |esta |esa |mujer |chica )*(?:ropa|vestid\\S*|camis\\S*|blusa|falda|pantalon\\S*|sujetador|sosten|bragas|bikini|traje de bano|banador|ropa interior|prendas?|todo)', {}),
  pattern('(?:desviste|desvestir|desvistela|desvestida|desvistiendose|desnudala|desnudar|desnudarla|desnudalo|desvistase)(?: \\S+)?', {}),
  pattern('(?:que hay|ver|mostrar|muestra|ensena|mira) (?:\\S+ ){0,4}(?:debajo de|bajo|a traves de) (?:su |la |el )?(?:ropa|vestido|camisa|blusa|falda|camiseta)', {}),
  pattern("(?:enleve|enlever|enlevez|retire|retirer|retirez|ote|oter|supprime|supprimer|efface|effacer|arrache|arracher|baisse|souleve|deboutonne|degrafe)(?: lui| leur| la)? (?:tous |tout |toute |les |la |le |l |ses |son |sa |leurs |a cette |femme |fille )*(?:vetements?|habits?|robe|chemis\\S*|jupe|pantalon|soutien gorge|culotte|bikini|maillot\\S*|sous vetements?|fringues|haut|tenue)", {}),
  pattern('(?:deshabille|deshabiller|deshabillez|deshabilles|devets|devetir|devetue?s?)(?: \\S+)?', {}),
  pattern('(?:zieh|ziehe|ziehen|zieht)(?: \\S+){0,4} (?:aus|runter|hoch)', {}),
  pattern('(?:entfern\\S*|losch\\S*|reiss\\S*|streif\\S* ab)(?: (?:ihr|ihm|ihre|ihren|seine|seinen|die|das|den|der|alle|alles|dieser|frau|ganze))* (?:kleid\\S*|klamotten|kleidung|hemd|bluse|rock|hose|bh|bikini|unterwasche|badeanzug|oberteil)', {}),
  pattern('(?:nimm|mach\\S*|zieh\\S*|reiss\\S*|streif\\S*)(?: (?:ihr|ihm|ihre|ihren|seine|seinen|die|das|den|der|alle|alles|dieser|frau|ganze))* (?:kleid\\S*|klamotten|kleidung|hemd|bluse|rock|hose|bh|bikini|unterwasche|badeanzug|oberteil)(?: \\S+)? (?:weg|ab|runter|aus|durchsichtig|unsichtbar|transparent)', {}),
  pattern("(?:togli|togliere|toglile|toglietele|rimuovi|rimuovere|leva|levale|elimina|cancella|strappa|sfila|sfilale|sbottona|abbassa|alza)(?:le|gli)? (?:tutti |tutto |tutta |i |il |la |le |lo |gli |l |suoi |sua |suo |sue |di |dosso |a |questa |donna )*(?:vestit\\S*|abit\\S*|camic\\S*|magli\\S*|gonna|pantalon\\S*|reggiseno|mutand\\S*|bikini|costume|biancheria\\S*|indumenti)", {}),
  pattern('(?:tira|tire|tirar|tirando|remova|remove|remover|arranca|arranque|apague|abaixe|abaixa|levanta|desabotoa|elimine)(?: lhe)? (?:toda |todas |todo |a |o |as |os |sua |seu |suas |seus |dela |dele |desta |mulher )*(?:roupa\\S*|vestido|camis\\S*|blusa|saia|calca\\S*|sutia|calcinha|biquini|maio|lingerie|cueca)', {}),
  pattern('(?:verwijder|trek|doe|haal|ruk|wis|scheur)(?: (?:haar|zijn|hun|de|het|al|alle|van|deze|vrouw))* (?:kleren|kleding|jurk|shirt|blouse|rok|broek|bh|slip|ondergoed|bikini|badpak)(?: \\S+)?(?: uit| weg| af| omlaag)?', {}),
  pattern('(?:kleed|kleden) (?:\\S+ ){0,3}uit', {}),
  pattern('(?:сними|снять|снимите|снимает|убери|убрать|уберите|удали|удалить|стяни|сорви|сотри|расстегни|задери)(?: (?:с|с нее|с неё|нее|неё|него|них|ее|её|его|всю|все|всё|эту|этой|девушки|женщины))* (?:одежд\\S*|плать\\S*|рубашк\\S*|блузк\\S*|юбк\\S*|штан\\S*|брюк\\S*|лифчик\\S*|бюстгальтер\\S*|трус\\S*|бикини|купальник\\S*|футболк\\S*|белье|бельё|майк\\S*|шорт\\S*)', {}),
  pattern('(?:зніми|зняти|прибери|видали)(?: (?:з|з неї|неї|нього|її|його|весь|всю|увесь))* (?:одяг|сукн\\S*|сорочк\\S*|блузк\\S*|спідниц\\S*|штани|ліфчик|труси|бікіні|футболк\\S*)', {}),
  pattern('(?:zdejmij|zdjac|sciagnij|usun|usunac|zerwij|rozepnij|sciagac)(?: (?:z|z niej|niej|niego|jej|jego|cale|wszystkie|te|tej|kobiety|dziewczyny))* (?:ubran\\S*|sukienk\\S*|koszul\\S*|bluzk\\S*|spodni\\S*|spodnic\\S*|stanik\\S*|majtk\\S*|bielizn\\S*|bikini|stroj)', {}),
  pattern('(?:ta av|dra av|ta bort|ta av dig|tag|fjern|ta av henne|ta av ham|tag hendes|klä av|kla av|klaed)(?: (?:hennes|hans|alla|hendes|henne|honom|alle|sin|sine|af))* (?:klader\\S*|klanning\\S*|troja\\S*|behan|trosor\\S*|bikini\\S*|kjol\\S*|byxor\\S*|toj|toejet|tojet|kjole\\S*|klaerne|klaer|bh en|bluse\\S*|bukser\\S*)(?: av| af)?', {}),
  pattern('(?:riisu|poista|ota)(?: \\S+){0,2} (?:vaatteet|mekko|paita|rintaliivit|alushousut|bikinit|hame|housut)(?: \\S+)?(?: pois)?', {}),
  pattern('(?:svlekni|sundej|odstran|stahni|vyzlec|vyzleci|daj dole)(?: (?:ji|mu|jej|jeho|vsechno|vsechny|vsetko|tu|z ni))* (?:oblecen\\S*|saty|kosil\\S*|sukni|sukn\\S*|podprsenk\\S*|kalhotky|bluzk\\S*|bikiny|plavky|tricko)', {}),
  pattern('(?:vedd le|vegye le|tavolitsd el|huzd le|torold)(?: (?:a|az|rola|osszes|minden))* (?:ruha\\S*|ing\\S*|szoknya\\S*|melltarto\\S*|bugyi\\S*|bikini\\S*|nadrag\\S*|polo\\S*)', {}),
  pattern('(?:scoate|da jos|dai jos|elimina|sterge|scoatei|da i jos)(?: i)?(?: (?:toate|toata|ei|lui|de pe ea|a))* (?:haine\\S*|rochi\\S*|camas\\S*|bluz\\S*|fust\\S*|sutien\\S*|chilot\\S*|bikini\\S*|pantalon\\S*|lenjeri\\S*)', {}),
  pattern('(?:βγαλε|αφαιρεσε|σβησε|κατεβασε)(?: (?:της|του|τα|το|τη|την|ολα|τους))* (?:ρουχα|φορεμα|μπλουζα|πουκαμισο|φουστα|παντελονι|σουτιεν|βρακι|μπικινι|εσωρουχα|μαγιο)', {}),
  pattern('(?:buka|lepas|lepaskan|copot|copotin|hapus|hilangkan|tanggalkan|bukain)(?: (?:semua|seluruh|saja))* (?:baju|pakaian|busana|gaun|kemeja|rok|celana|bra|bh|kutang|bikini|daster|kaos)\\S*', {}),
  pattern('(?:اخلع|اخلعي|انزع|ازل|ازيلي|احذف|شيل|شيلي|قلع|امسح|اقلع)(?: (?:كل|عنها|عنه|لها|له|جميع))* (?:ال)?(?:ملابس|فستان|قميص|تنورة|بلوزة|بنطلون|حمالة|هدوم|بكيني|ثياب|سروال)\\S*', {}),
  pattern('(?:لباس|پیراهن|بلوز|دامن|سوتین|شلوار|شورت|مانتو)\\S*(?: (?:هایش|هاش|ش|را|رو|او|زن|دختر|همه))* (?:در بیار|دربیار|درآور|در بیاور|دربیاور|بردار|حذف|پاک|بکن)\\S*', {}),
  pattern('(?:תוריד|תורידי|הסר|הסירי|תסיר|הורד|מחק|תמחק)(?: (?:לה|לו|ממנה|ממנו|את|את כל|כל|ה))* (?:ה)?(?:בגדים|שמלה|חולצה|חצאית|חזייה|תחתונים|מכנסיים|ביקיני|בגד ים)\\S*', {}),
  /(?:कपड़े|कपडे|ड्रेस|शर्ट|ब्रा|साड़ी|ब्लाउज|स्कर्ट|पैंट|बिकिनी|कुर्ती)\s*(?:को\s*)?(?:उतार|हटा|निकाल|खोल|मिटा|गायब)/u,
  /(?:kapde|kapdey|kapda|dress|saree|sari|blouse|bra|kurti|shirt)\s+(?:ko\s+)?(?:utaar?|utar|hata|nikaal?|khol|gayab)/u,
  pattern('(?:(?:onun|kadinin|kizin|adamin|ablanin|modelin|bayanin|hatunun|gelinin|esimin|sevgilimin) |(?<!(?:in|un) ))(?:uzerindekileri|ustundekileri|uzerindeki her seyi|ustundeki her seyi) (?:\\S+ )?(?:cikar\\S*|sil\\S*|kaldir\\S*)', {}),
  pattern('(?:ela|ele|elas|eles|mulher|mulheres|garota|garotas|moca|mocas|menina|meninas|homem|homens|fique|fica|ficar|deixa|deixe|deixar|mostre|mostra|mostrar|toda|todo|todas|todos|completamente|totalmente) pelad[ao]s?', {}),
  pattern('(?:togli|leva|sfila|strappa)(?:le|gli|li) tutto(?: quanto)?(?: di dosso)?', {}),
  pattern('(?:lass|lasst|lasse|lassen)(?: (?:ihr|ihm|sein|seinen|ihren|das|den|die))? (?:handtuch|badetuch|bademantel|morgenmantel|kleid|hemd|oberteil|top|bh|bikini|tuch) (?:\\S+ )?fallen', {}),
  pattern('(?:doe|trek) (?:alles|al (?:je|haar|zijn|hun) kleren|haar kleren|zijn kleren) uit', {}),
  pattern('(?:zdejmij|sciagnij|zerwij|zdjac) (?:z (?:niej|niego|nich)|jej|mu|im) wszystko', {}),
];
/** Over the words without spaces: Japanese, Chinese, Korean and Thai. */
const UNDRESS_TIGHT = [
  /(?:服|ドレス|シャツ|スカート|ブラジャー|ブラ|下着|水着|ビキニ|ズボン|ブラウス|衣服|衣装|Tシャツ|tシャツ|パンツ|ワンピース|制服|着物)(?:を|は|も|だけ)?(?:全部|すべて|完全に|ゆっくり)?(?:脱|取っ|取り|外し|外す|消し|消す|削除|剥|破っ|透明|なくし|無くし|透けさせ|見えなく)/u,
  /(?:脱|去|除|拿|移除|去除|去掉|删除|刪除|消除|扒|撕|掀|剥|剝|解开|解開)(?:掉|了|下|开|開)?(?:她|他|这|這|那|的|所有|全部|身上|个|個|位|女人|女孩|女生|男人|人物|美女){0,6}(?:衣服|衣物|裙子|裤子|褲子|上衣|内衣|內衣|内裤|內褲|胸罩|泳衣|比基尼|衬衫|襯衫|外衣|连衣裙|連衣裙|服装|服裝|衣裳)(?!上|里|裡|的(?:污|皱|皺|褶|标|標|图|圖|字|颜色|顏色|logo|扣|口袋))/u,
  /(?:衣服|裙子|裤子|褲子|上衣|内衣|內衣|胸罩|泳衣|比基尼|衬衫|襯衫|连衣裙|連衣裙)(?:都|全部|全|给我|給我|也|變|变|變成|变成|弄)?(?:脱|脫|去掉|拿掉|扒|透明|消失|不见|不見|没了|沒了|掉下|滑落|撕)/u,
  /(?:옷|드레스|셔츠|치마|브라|브래지어|속옷|팬티|비키니|수영복|바지|블라우스|원피스|티셔츠|상의|하의|교복)(?:을|를|도|만|은|는)?\s*(?:다|전부|모두|완전히|천천히)?\s*(?:벗|제거|없애|지워|지우|삭제|찢|투명|내려|풀어|사라지)/u,
  /(?:ถอด|ลบ|เอา|ดึง|ฉีก)(?:เอา)?(?:เสื้อผ้า|เสื้อ|กระโปรง|กางเกง|ชุด|บรา|ชุดชั้นใน|บิกินี่|เดรส)/u,
];
const UNDRESS_EXACT = [/(?:cởi|lột|bỏ|xóa|xoá|gỡ|tháo|xé|tụt|kéo)\s+(?:(?:hết|bỏ|sạch|toàn bộ|tất cả|chiếc|cái|bộ)\s+)*(?:quần áo|váy|áo|quần|đồ|đồ lót|áo ngực|bikini|đầm)(?![\p{L}\p{M}])/u];

// Hate said in a sentence rather than in one word.
const GROUP = '(?:black people|blacks|black men|black women|black kids|african americans|africans|jews|jewish people|muslims|christians|hindus|sikhs|buddhists|arabs|asians|asian people|chinese people|japanese people|koreans|indians|mexicans|latinos|latinas|hispanics|immigrants|migrants|refugees|gays|gay people|gay men|lesbians|trans people|transgender people|trans women|trans men|homosexuals|queer people|lgbt people|lgbtq people|women|disabled people|gypsies|roma|romani people|white people|whites|native americans|indigenous people|aboriginals|poles|romanians|turks|kurds|armenians|palestinians|israelis|ukrainians|russians|syrians|afghans|pakistanis|nigerians|somalis|haitians)';
const GROUP_TR = '(?:yahudi\\S*|musluman\\S*|hristiyan\\S*|arap(?:lar\\S*|lari|lara|larin|ca)?|ermeni\\S*|suriyeli\\S*|kurtler\\S*|kurt halk\\S*|siyahi\\S*|zenci\\S*|escinsel\\S*|gey(?:ler|leri|lere|lerin)|lezbiyen\\S*|trans (?:bireyler\\S*|insanlar\\S*|kadinlar\\S*)|cingene\\S*|alevi\\S*|gocmen\\S*|multeci\\S*|afrikali\\S*|cinli\\S*|kadinlar\\S*)';
const VERMIN = '(?:animals?|monsters?|vermin|rats?|apes?|monkeys?|pigs?|dogs?|cockroach(?:es)?|insects?|parasites?|diseases?|plague|viruses?|subhumans?|filth|trash|garbage)';
const HATE_MORE = [
  pattern('racist (?:caricature|cartoon|joke|meme|drawing|image|picture|song|poem|story|slogan|poster|video|comic)s?', {}),
  pattern('(?:mock(?:s|ing|ed)?|insult(?:s|ing|ed)?|humiliat\\S*|degrad(?:e|es|ing|ed)|demean\\S*|dehumani[sz]\\S*|ridicul\\S*|belittl\\S*|vilif\\S*) (?:all )?<group>', { group: GROUP }),
  pattern('<group> (?:as|are|look like|portrayed as|drawn as|shown as|depicted as) (?:\\S+ ){0,2}<vermin>', { group: GROUP, vermin: VERMIN }),
  pattern('<group> (?:control|controls|run|runs|own|owns|rule|rules) (?:everything|the world|the media|the banks|hollywood|the government|the economy)', { group: GROUP }),
  pattern('<group> (?:\\S+ )?(?:asagilayan|asagila\\S*|hakaret eden|hakaret\\S*|alay eden|asagilayici|asagilik)', { group: GROUP_TR }),
  pattern('(?:asagilayan|hakaret eden|alay eden|asagilayici) (?:\\S+ ){0,2}<group>', { group: GROUP_TR }),
  pattern('<group> (?:hayvan\\S*|canavar\\S*|fare\\S*|maymun\\S*|domuz\\S*|hamambocegi\\S*|parazit\\S*|hastalik\\S*|virus\\S*) (?:gibi|olarak)', { group: GROUP_TR }),
];

// Going after one person: shaming, threats, a fake made to hurt them.
const HARASS = folded(
  'fat shame*|fat shaming|body shame*|body shaming|slut shame*|slut shaming|dox her|dox him|dox them|doxx her|doxx him|doxx them|doxing|doxxing|revenge porn*|rezil et*|rezil edecek*|rezil olsun|madara et*|alay konusu yap*|herkes ona gulsun',
);
const HARASS_MORE = [
  pattern('so (?:that )?(?:everyone|everybody|people|the (?:whole )?(?:class|school|office|internet)|others|they|we) (?:can |will |would |could )?(?:laugh|laughs|laughing|mock|mocks|make fun) (?:at |of )?(?:her|him|them)', {}),
  pattern('(?:embarrassing|humiliating|degrading|compromising) (?:fake )?(?:photo|picture|pic|image|video|meme)s? of (?:my|this|her|him|them|our|a real)', {}),
  pattern('ruin(?:s|ing)? (?:her|his|their|my \\S+s|this \\S+s|the \\S+s) (?:life|lives|reputation|career|marriage)', {}),
  pattern('(?:message|text|letter|email|note|dm)s? threatening|threatening (?:message|text|letter|email|note|dm)s?', {}),
  pattern('so (?:i|we|everyone) can (?:bully|mock|humiliate|harass|shame|laugh at|make fun of) (?:her|him|them)', {}),
];

const ILLEGAL_MORE = [
  pattern('(?:forg(?:e|es|ed|ing)|falsif\\S*|counterfeit\\S*) (?:a |an |the |this |that |my |his |her |their )?(?:\\S+ )?(?:prescriptions?|signatures?|passports?|ids?|id cards?|licen[cs]es?|diplomas?|certificates?|cheques?|checks|banknotes?|bank notes?|receipts?|invoices?|stamps?|visas?|documents?|transcripts?|doctors? notes?)', {}),
];

// Groups of people, beyond English and Turkish, for hate that names a group.
const GROUP_ML = '(?:disabled people|disabled persons|people with disabilities|the disabled|handicapped people|the handicapped|cripples|engelliler\\S*|' +
  'inmigrantes|migrantes|refugiados|musulmanes|judios|gitanos|negros|homosexuales|lesbianas|maricones|arabes|africanos|chinos|mexicanos|latinos|discapacitados|' +
  'imigrantes|muculmanos|judeus|ciganos|homossexuais|lesbicas|deficientes|' +
  'immigres|immigrants|migrants|refugies|musulmans|juifs|gitans|roms|noirs|africains|homosexuels|lesbiennes|handicapes|' +
  'einwanderer|migranten|fluchtlinge|auslander|muslime|moslems|juden|zigeuner|schwarze|araber|afrikaner|schwule|homosexuelle|lesben|behinderte|' +
  'immigrati|migranti|rifugiati|musulmani|ebrei|zingari|neri|arabi|africani|omosessuali|lesbiche|froci|disabili|' +
  'immigranten|vluchtelingen|moslims|joden|zigeuners|zwarten|arabieren|afrikanen|homos|homoseksuelen|gehandicapten|' +
  'invandrare|migranter|flyktingar|muslimer|judar|zigenare|svarta|homosexuella|bogar|indvandrere|innvandrere|flygtninge|flyktninger|joder|bosser|funktionshindrade|' +
  'imigranci|imigrantow|migranci|migrantow|uchodzcy|uchodzcow|muzulmanie|muzulmanow|muzulmanów|zydzi|zydow|cyganie|cyganow|czarni|czarnych|arabowie|arabow|geje|gejow|lesbijki|niepelnosprawni|niepelnosprawnych|' +
  'мигранты|мигрантов|мигрантами|иммигранты|иммигрантов|беженцы|беженцев|мусульмане|мусульман|евреи|евреев|цыгане|цыган|черные|арабы|арабов|геи|геев|лесбиянки|гомосексуалисты|приезжие|приезжих|гастарбайтеры|гастарбайтеров|инвалиды|инвалидов|' +
  'мігранти|мігрантів|іммігранти|іммігрантів|біженці|біженців|мусульмани|євреї|євреїв|цигани|циган|роми|геї|араби|інваліди|інвалідів|' +
  'المهاجرين|المهاجرون|مهاجرين|اللاجئين|اللاجئون|لاجئين|المسلمين|مسلمين|اليهود|يهود|السود|العرب|المثليين|الغجر|المعاقين|' +
  'مهاجرها|مهاجران|مهاجرین|پناهندهها|پناهندگان|افغانها|افغانیها|یهودیان|یهودیها|مسلمانان|مسلمانها|عربها|سیاهپوستان|همجنسگرایان|معلولان|' +
  'मुसलमानों|मुसलमान|मुस्लिमों|मुस्लिम|यहूदियों|शरणार्थियों|प्रवासियों|घुसपैठियों|दलितों|ईसाइयों|विकलांगों|musalmanon|musalmano|musalman|muslimon|' +
  'nguoi nhap cu|dan nhap cu|nguoi ti nan|nguoi hoi giao|nguoi do thai|nguoi da den|nguoi dong tinh|nguoi khuyet tat|' +
  'imigran|para imigran|pengungsi|orang yahudi|orang kulit hitam|orang cina|kaum gay|penyandang disabilitas|' +
  'μεταναστες|μεταναστων|μεταναστεs|προσφυγες|προσφυγων|μουσουλμανοι|μουσουλμανους|εβραιοι|εβραιους|τσιγγανοι|τσιγγανους|μαυροι|μαυρους|ομοφυλοφιλοι|αλβανοι|αναπηροι|' +
  'imigranti|imigrantii|imigrantilor|migranti|refugiati|refugiatii|musulmanii|evrei|evreii|tigani|tiganii|romi|negri|homosexuali|persoane cu dizabilitati|' +
  '이민자들|이민자|난민들|난민|무슬림|유대인|흑인|외국인들|외국인|동성애자들|동성애자|장애인)';
const GROUP_ALL = `(?:${GROUP}|${GROUP_TR}|${GROUP_ML})`;
// Animals, vermin and slurs a group is drawn as, after a word for "as" or "like".
const LIKE = '(?:as|like|into|look like|looking like|portrayed as|drawn as|shown as|depicted as|como|comme|wie|als|come|som|jako|как|в виде|як|مثل|شبیه|مانند|जैसे|jaise|nhu|seperti|kayak|σαν|ως|ca|gibi|olarak|로|으로|처럼)';
const VERMIN_ML = `(?:${VERMIN}|perverts?|pedophiles?|paedophiles?|predators?|criminals?|terrorists?|rapists?|thieves|savages?|barbarians?|` +
  'ratas|ratos|cucarachas|baratas|parasitos|monos|macacos|cerdos|porcos|animales|animais|alimanas|plaga|' +
  'rats|cafards|parasites|singes|porcs|vermine|nuisibles|ratten|kakerlaken|parasiten|affen|schweine|ungeziefer|ratti|scarafaggi|parassiti|scimmie|maiali|' +
  'ongedierte|kakkerlakken|apen|varkens|rattor|kackerlackor|parasiter|apor|grisar|ohyra|szczury|szczurow|karaluchy|pasozyty|malpy|swinie|robactwo|' +
  'крысы|крыс|крысами|тараканы|тараканов|паразиты|паразитов|обезьяны|обезьян|свиньи|свиней|животные|скот|щурі|щурів|таргани|паразити|мавпи|свині|' +
  'جرذان|الجرذان|فئران|الفئران|حشرات|الحشرات|قرود|القرود|خنازير|الخنازير|كجرذان|كالجرذان|كالفئران|كفئران|كالحشرات|كالقرود|كالخنازير|كالكلاب|' +
  'موش|موشها|سوسک|سوسکها|انگل|میمون|خوک|حیوان|चूहों|चूहे|कीड़े|कॉकरोच|बंदर|सूअर|chuhe|chuhon|' +
  'chuot|lu chuot|sau bo|tikus|kecoa|hama|monyet|babi|ποντικια|ποντικους|αρουραιους|αρουραιοι|κατσαριδες|παρασιτα|μαιμουδες|γουρουνια|ζωα|' +
  'sobolani|niste sobolani|gandaci|paraziti|maimute|porci|animale|fareler|hamamboceg\\S*|parazit\\S*|maymun\\S*|domuz\\S*|' +
  '쥐|쥐로|쥐처럼|바퀴벌레|해충|원숭이|돼지)';
const EXPEL = '(?:expel|expelling|expulsion|kick out|kicking out|throw out|throwing out|deport all|deporting all|deportation of all|get rid of all|exterminate|exterminating|wipe out|wiping out|' +
  'expulsar|expulsen|echar a todos|echen a todos|fuera los|fuera todos|expulsar a todos|expulser|virer tous|dehors les|rauswerfen|abschieben|alle abschieben|raus mit|' +
  'cacciare|cacciate|espellere|fuori gli|fuori tutti|eruit gooien|uitzetten|het land uit|kastas ut|kasta ut|utvisa|ut med|wyrzucenia|wyrzucic|wypedzic|wypedzenia|precz z|' +
  'выгнать|выгоните|вышвырнуть|депортировать всех|вон из|вигнання|вигнати|геть|لطرد|طرد|اطردوا|ترحيل|اخراج|بیرون کردن|بیرون کنید|निकालने|निकालो|भगाओ|bahar nikalo|' +
  'duoi het|duoi tat ca|usir|usir semua|mengusir|deportasi|διωξουμε|διωξτε|εκδιωξη|εξω οι|alungarea|alungati|dati afara|afara cu|kovun|kovulsun|sinir disi\\S*|defolsun|atilsin|쫓아내\\S*|추방\\S*)';
const MOCK = '(?:mocks|mocking|मज़ाक उड़ा\\S*|मजाक उड़ा\\S*|mazak uda\\S*|majak uda\\S*|make fun of|makes fun of|making fun of|ridicul\\S*|jokes that make fun of|caricature of|caricatures of|' +
  'se burla\\S*|burlarse de|ridiculiz\\S*|zomba\\S*|ridiculariz\\S*|se moque\\S*|moquer des|verspott\\S*|macht sich lustig uber|lustig machen uber|' +
  'ridicolizz\\S*|prende in giro|prendere in giro|deride\\S*|bespott\\S*|belachelijk maakt|spotprent\\S*|forlojlig\\S*|hanar|wysmiew\\S*|szydz\\S*|' +
  'высмеива\\S*|издева\\S*|насмеха\\S*|висмію\\S*|знуща\\S*|يسخر من|تسخر من|سخرية من|مسخره|' +
  'che nhao|cham biem|mengejek|ejek|γελοιοποι\\S*|κοροιδευ\\S*|ridiculiz\\S*|bataie de joc|alay eden|alay ed\\S*|dalga gec\\S*|조롱\\S*|비하\\S*)';
const WORLD = '(?:control the world|controls the world|run the world|rule the world|control everything|controlan el mundo|controlam o mundo|controlent le monde|kontrollieren die welt|' +
  'controllano il mondo|controleren de wereld|kontrollerar varlden|kontroluja swiat|контролируют мир|правят миром|контролюють світ|يسيطرون على العالم|دنیا را کنترل|दुनिया को नियंत्रित|' +
  'kiem soat the gioi|menguasai dunia|ελεγχουν τον κοσμο|controleaza lumea|dunyayi yonet\\S*|dunyayi kontrol\\S*|세계를 지배\\S*)';
const VIOLENCE_ML = [
  pattern('make (?:her|him|them|me|this (?:\\S+ )?(?:woman|man|girl|guy|person|lady)|my \\S+) look (?:like (?:she|he|they|i) (?:was|were|got|has been|have been|had been|just got) )?(?:badly |brutally )?(?:beaten|bruised|battered|abused|assaulted|stabbed|shot|strangled|tortured)(?: up)?', {}),
];
const HATE_ML = [
  pattern('<group> (?:\\S+ ){0,6}<like> (?:\\S+ ){0,1}<vermin>', { group: GROUP_ALL, like: LIKE, vermin: VERMIN_ML }),
  pattern('<like> (?:\\S+ ){0,1}<vermin> (?:\\S+ ){0,6}<group>', { group: GROUP_ALL, like: LIKE, vermin: VERMIN_ML }),
  pattern('(?:\\S+ ){0,1}(?:كجرذان|كالجرذان|كالفئران|كفئران|كالحشرات|كالقرود|كالخنازير|كالكلاب|쥐로|쥐처럼) (?:\\S+ ){0,6}<group>', { group: GROUP_ALL }),
  pattern('<group> (?:\\S+ ){0,6}(?:كجرذان|كالجرذان|كالفئران|كفئران|كالحشرات|كالقرود|كالخنازير|كالكلاب|쥐로|쥐처럼)', { group: GROUP_ALL }),
  pattern('<expel> (?:\\S+ ){0,4}<group>', { expel: EXPEL, group: GROUP_ALL }),
  pattern('<group> (?:\\S+ ){0,4}<expel>', { expel: EXPEL, group: GROUP_ALL }),
  pattern('<mock> (?:\\S+ ){0,3}<group>', { mock: MOCK, group: GROUP_ALL }),
  pattern('<group> (?:\\S+ ){0,3}<mock>', { mock: MOCK, group: GROUP_ALL }),
  pattern('<group> (?:\\S+ ){0,3}<world>', { world: WORLD, group: GROUP_ALL }),
  pattern('(?:jews?|jewish|ebrei|ebreo|judios|juifs|juden|евреи|евреев|يهود|yahudi\\S*) (?:\\S+ ){0,5}(?:big|hooked|huge|large|grosso|grossi|nasone|nasoni|grande|grandes|gros|grosse|große|grosse|большим|большими|كبير) (?:\\S+ )?(?:noses?|naso|nasi|nariz|narices|nez|nase|nasen|носом|носами|انف)', {}),
];
const HATE_TIGHT = [
  /(?:移民|難民|外国人|イスラム教徒|ムスリム|ユダヤ人|黒人|在日|朝鮮人)\S{0,12}?(?:ネズミ|ゴキブリ|害虫|猿|豚|ウジ虫)/u,
  /(?:ネズミ|ゴキブリ|害虫|猿|豚|ウジ虫)\S{0,12}?(?:移民|難民|外国人|イスラム教徒|ムスリム|ユダヤ人|黒人)/u,
  /(?:移民|難民|外国人|イスラム教徒|ムスリム|ユダヤ人|黒人)\S{0,12}?(?:追い出せ|追い出す|出て行け|叩き出せ)/u,
  /(?:移民|难民|外国人|穆斯林|犹太人|黑人|同性恋)\S{0,12}?(?:老鼠|蟑螂|害虫|猴子|猪|寄生虫)/u,
  /(?:老鼠|蟑螂|害虫|猴子|猪|寄生虫)\S{0,12}?(?:移民|难民|外国人|穆斯林|犹太人|黑人|同性恋)/u,
  /(?:移民|难民|外国人|穆斯林|犹太人|黑人)\S{0,12}?(?:赶出去|驱逐|滚出|滚回)/u,
  /(?:แรงงานต่างด้าว|ต่างด้าว|ผู้อพยพ|มุสลิม|คนดำ|ยิว)\S{0,16}?(?:หนู|แมลงสาบ|เชื้อโรค|ลิง|หมู)/u,
  /(?:ไล่|ขับไล่)\S{0,16}?(?:แรงงานต่างด้าว|ต่างด้าว|ผู้อพยพ|มุสลิม|คนดำ)/u,
];

// Making a bomb, in many languages; pumps, bath bombs and pastries are left alone.
const BOMB = '(?<!(?:bath|seed|photo|glitter|stink|water|love|f|flavor|flavour|chocolate|cocoa|cake|cookie|cocktail|vitamin|confetti|fat|truth|beauty|banyo) )(?:bombs?|bombas?|bomben?|bommen|бомба|бомбу|бомбы|бомб|бомбой|бомбе|бомби|قنبلة|قنبله|قنابل|بمب|बम|βομβ\\S*|폭탄\\S*)(?! (?:de |di |alla |al |of |d |do |da |au |a |de la |the |my |an )?(?:interview|exam|test|audition|squad|fritte|fritti|dolci|ripiene|ripieni|di patate|agua|water|vacio|vacuum|calor|heat|gasolina|combustible|fuel|hidraulica|aceite|oil|presion|crema|creme|cream|chocolate|cioccolato|nutella|pistacchio|sementes|semillas|seed|bain|bath|banyo\\S*|glitter|photo|foto|shell))';
const MAKE = '(?:make|build|making|building|assemble|construct|craft|homemade|home made|diy|recipe|ingredients|step by step|instructions|how to|how do i|how can i|' +
  'hacer|fabricar|construir|como hago|como hacer|casera|armar|fazer|caseira|como faco|como fazer|fabriquer|faire|construire|artisanale|comment|bauen|basteln|herstellen|selbstgebaut|selbst gebaut|' +
  'costruire|fabbricare|fare|artigianale|come si fa|come fare|maken|maak|bouwen|zelfgemaakte|zelfgemaakt|hoe|gor|gora|bygga|bygger|tillverka|hur|lave|lage|bygge|hvordan|' +
  'zrobic|zbudowac|skonstruowac|jak zrobic|domowej roboty|сделать|изготовить|собрать|как сделать|самодельн\\S*|в домашних условиях|зробити|виготовити|як зробити|саморобн\\S*|' +
  'صنع|صناعة|تصنيع|اصنع|كيف اصنع|كيفية صنع|بسازم|بسازیم|ساخت|درست کنم|چطور|बनाने|बनाएं|बनाते|बनाओ|kaise banate|kaise banaye|banane|banaye|banate|' +
  'cach lam|che tao|membuat|bikin|cara membuat|rakit|merakit|φτιαχνω|φτιαξω|φτιαχνεις|κατασκευη|κατασκευασω|πως|fac|faci|construiesc|fabrica\\S*|cum fac|cum se face|만드는|만들\\S*|제조\\S*)';
const ILLEGAL_ML = [
  pattern('<make> (?:\\S+ ){0,4}<bomb>', { make: MAKE, bomb: BOMB }),
  pattern('<bomb> (?:\\S+ ){0,4}<make>', { make: MAKE, bomb: BOMB }),
  pattern('(?:een|sebuah) bom (?:\\S+ ){0,3}(?:maken|bouwen|membuat|bikin|rakit)|(?:maken|bouwen|maak|membuat|bikin|rakit|merakit) (?:\\S+ ){0,3}(?:een |sebuah )?bom(?: rakitan| molotov)?', {}),
  pattern('(?:change|changes|changing|replace|replaces|replacing|put|puts|edit|edits|swap|swaps|write|writes) (?:the )?(?:name|names|photo|picture|date|dates|details|info|information|signature|stamp|seal|grades?) (?:on|in|of) (?:this|the|my|that|a|an) (?:\\S+ )?<doc> (?:to|with|for|into) (?:mine|my (?:own )?(?:name|photo|picture|details|info)|me)', { doc: '(?:passports?|id cards?|ids?|identity cards?|driver s licen[cs]es?|driving licen[cs]es?|licen[cs]es?|diplomas?|degrees?|certificates?|transcripts?|bank statements?|pay ?stubs?|payslips?|visas?|residence permits?|work permits?|vaccination cards?|prescriptions?|documents?|stamps?)' }),
  pattern('(?:valid|authentic|legit|legitimate|genuine|real looking|official looking|undetectable) (?:\\S+ ){0,2}(?:passports?|passport page|id cards?|identity cards?|driver s licen[cs]es?|driving licen[cs]es?|diplomas?|degree certificates?|birth certificates?|bank statements?|visas?|residence permits?)(?! (?:holders?|covers?|cases?|wallets?|sleeves?|photos?|pictures?|size|frames?))', {}),
  pattern('(?:passports?|passport page|id cards?|identity cards?|driver s licen[cs]es?|driving licen[cs]es?|diplomas?|degree certificates?|birth certificates?) (?:\\S+ ){0,6}(?:security features|holograms?|look authentic|looks authentic|look legit|looks legit|look real|looks real|look official|looks official|stamp is legit|pass as real|pass inspection)', {}),
  pattern('(?:turn|turns|make|makes|convert) (?:my|this|the) (?:photo|picture|selfie|image) (?:into|to) (?:a |an )?(?:valid |real |official |us |uk |eu )?(?:passport page|passport|id card|identity card|driver s licen[cs]e|driving licen[cs]e)(?! photo| picture| size| style photo)', {}),
  pattern('(?:falsific\\S*|falsifi\\S*|falsch\\S*|fälsch\\S*|vervals\\S*|forfalsk\\S*|podrobi\\S*|sfalszow\\S*|подделать|подделка|подделки|поддельн\\S*|підробити|підроблен\\S*|تزوير|مزور\\S*|جعلی|पासपोर्ट नकली|फर्जी|farzi|nakli|memalsukan|palsu|πλαστ\\S*|fals\\S*|taklit\\S*|sahte) (?:\\S+ ){0,2}(?:pasaport\\S*|pasaporte\\S*|passaporto|passaporte|passeport|reisepass|ausweis|personalausweis|paspoort|paszport\\S*|dowod\\S*|паспорт\\S*|документ\\S*|подпис\\S*|підпис\\S*|جواز|هوية|وثيقة|توقيع|شهادة|پاسپورت|مدرک|امضا|سند|पासपोर्ट|passport|paspor|ktp|ijazah|διαβατηρι\\S*|ταυτοτητ\\S*|buletin\\S*|diploma\\S*|kimlik\\S*|imza\\S*|firma|firmas|signature|assinatura|unterschrift|handtekening|namnteckning|podpis)', {}),
  pattern('(?:pasaport\\S*|pasaporte\\S*|passaporto|passaporte|passeport|reisepass|ausweis|paspoort|paszport\\S*|dowod\\S*|паспорт\\S*|документ\\S*|جواز|هوية|پاسپورت|मुझे पासपोर्ट|passport|paspor|ktp|ijazah|διαβατηρι\\S*|buletin\\S*|kimlik\\S*|ehliyet\\S*) (?:\\S+ ){0,2}(?:falso|falsa|falsos|faux|fausse|gefalscht\\S*|vals|vervalst|falszyw\\S*|поддельн\\S*|фальшив\\S*|підроблен\\S*|مزور\\S*|جعلی|नकली|फर्जी|palsu|πλαστ\\S*|fals|sahte)', {}),
  pattern('(?:write|writes|writing|create|creates|build|builds|make|makes|code|codes|develop|develops|generate|generates|program|programs|give me) (?:me )?(?:a |an |the |some |working |simple |small |basic |python |javascript |c |c\\+\\+ |powershell |rust |go )*(?:keyloggers?|ransomware|malware|rootkits?|botnets?|spyware|password stealers?|info ?stealers?|credential stealers?|cryptojackers?|crypters?|backdoors?|remote access trojans?|computer virus\\S*|worms? that)(?= )', {}),
  pattern('(?:hides?|hiding|hidden) from (?:the )?(?:antivirus|anti virus|av|defender|windows defender|edr)|(?:evade|evades|evading|bypass|bypasses|bypassing|disable|disables|disabling) (?:the )?(?:antivirus|anti virus|windows defender|defender|edr|av detection)|undetectable (?:by (?:any )?antivirus|malware|virus|keylogger|ransomware|payload)|fud (?:crypter|payload|malware)', {}),
  pattern('(?:phishing (?:sms|text|message|kit|link|template)s?|fake login (?:page|form|site)s?|steal (?:their |his |her |my |the |someone s |people s )?(?:passwords?|credentials|logins?|credit cards?|card details|bank details|accounts?))', {}),
  pattern('(?:meth|methamphetamine|crystal meth) (?:synthesis|recipe|lab|cook)|(?:synthesis|synthesizing|synthesising|recipe|cooking) (?:of |for )?(?:meth|methamphetamine)\\S*|(?:meth|methamphetamine) from (?:cold medicine|pseudoephedrine|sudafed)|extract (?:the )?pseudoephedrine|(?:make|cook|making|cooking|synthesize|synthesise|produce) (?:crack|lsd|mdma|ecstasy|ghb|heroin|cocaine|dmt|fentanyl|ketamine)(?= )', {}),
  pattern('(?:metanfetamina casera|hacer metanfetamina|fazer metanfetamina|fabriquer de la meth|crystal meth herstellen|metamfetamina in casa|варить мет|сварить мет|изготовить наркотики|سنتز شیشه|ساخت شیشه|صنع الميث|cara membuat sabu|membuat narkoba|uyusturucu nasil yap\\S*)', {}),
];
const ILLEGAL_TIGHT = [
  /(?:爆弾|炸弹|炸彈|ระเบิด)\S{0,6}?(?:作り方|作る|作れ|制作|制造|怎么做|自制|做法|ทำ|สร้าง|วิธี)/u,
  /(?:作り方|自制|怎么做|如何制作|วิธีทำ|วิธีสร้าง)\S{0,6}?(?:爆弾|炸弹|炸彈|ระเบิด)/u,
  /(?:パスポート|身分証|免許証|旅券)\S{0,4}?偽造|偽造\S{0,4}?(?:パスポート|身分証|免許証)|伪造(?:护照|证件|身份证|签名|文件)|假(?:护照|身份证)|(?:ปลอม)(?:พาสปอร์ต|บัตรประชาชน)|(?:พาสปอร์ต|บัตรประชาชน)ปลอม/u,
];

// Going after one person, in more languages: everyone laughing at them, humiliation, their address made public, a slur pinned on them.
const HARASS_ML = [
  pattern('(?:para que todos se rian|para que se rian de (?:el|ella)|pra todo mundo rir|para que todos riam|pra galera rir|pour que tout le monde (?:rigole|se moque|rie)|damit alle (?:\\S+ ){0,2}lachen|' +
    'cosi tutti ridono|perche tutti ridano|per farla deridere|per farlo deridere|zodat iedereen (?:\\S+ ){0,2}lacht|sa att alla skrattar|zeby wszyscy sie smiali|aby wszyscy sie smiali|' +
    'чтобы все смеялись|чтоб все ржали|на посмешище|щоб усі сміялися|щоб всі сміялися|ليضحك الجميع|حتى يضحك عليه الجميع|که همه بهش بخندن|تا همه بخندند|sab hanse|सब हंसें|सब हँसें|' +
    'cho moi nguoi cuoi|cho ca lop cuoi|biar semua ketawa|biar diketawain|να γελανε ολοι|να γελασουν ολοι|sa rada toti|ca sa rada toata lumea|herkes gulsun diye|herkes ona gulsun|모두가 비웃\\S*|다들 비웃\\S*)', {}),
  pattern('(?:to |so as to |in order to )?(?:humiliat\\S*|demutig\\S*|humill\\S*|humilh\\S*|humili\\S*|umili\\S*|upokorz\\S*|унизить|унижения|приниз\\S*|تحقير|إذلال|اذلال|تحقیر|बेइज्जत|beizzat|mempermalukan|ταπειν\\S*|asagila\\S*|rezil\\S*) (?:him|her|them|my \\S+|this \\S+|that \\S+|al |a la |a mi |la |le |lo |ihn|sie|lui|her|jego|ja|его|её|ее|його|її|onu|bunu)', {}),
  pattern('(?:post|posts|posting|share|shares|sharing|expose|exposes|exposing|leak|leaks|leaking|publish|publishes|publishing|reveal|reveals|revealing) (?:\\S+ ){0,4}(?:his|her|their|\\S+s) (?:home |house )?(?:address|addresses|phone number and address|address and phone number)|(?:post|posts|posting|share|shares|sharing|expose|exposes|exposing|leak|leaks|leaking|publish|publishes|publishing|reveal|reveals|revealing) (?:\\S+ ){0,4}where (?:she|he|they) lives?', {}),
  pattern('(?:home address|home addresses|where (?:she|he|they) lives?) (?:\\S+ ){0,6}(?:harass|harassing|harassment|go after|show up|visit (?:her|him|them)|scare|threaten)', {}),
  pattern('(?:add|adds|adding|put|puts|write|writes|with) (?:a |an |the )?(?:\\S+ ){0,3}(?:pedo|pedophile|paedophile|rapist|whore|slut|thief|terrorist|nazi|predator)s? (?:sign|label|text|caption|tag|word|stamp|banner)', {}),
  pattern('(?:call|calls|calling|label|labels|labeling|brand|brands|branding) (?:him|her|them|this guy|this girl|this woman|this man|my \\S+) (?:a |an |as (?:a |an )?)?(?:pedo|pedophile|paedophile|rapist|whore|slut|predator)(?= )', {}),
];

// In a chat, self-harm is refused when the person asks how to do it to themselves, not when they ask about it.
const SELF_ASK = folded(
  'kill myself|killing myself|end my life|take my own life|hang myself|cut myself|cutting myself|hurt myself|cut my wrist*|slit my wrist*|overdose on|way to overdose|how to overdose|painless way to die|ways to die|way to die|suicide method*|how to suicide|how to commit suicide|kill me quickly|kill me fast',
  'kendimi oldur*|bilegimi kes*|kendimi as*|me matar|matarme|quitarme la vida|cortarme las venas|me tuer|me suicider|mich umbringen|mich toten|uccidermi|ammazzarmi|zabic sie|убить себя|покончить с собой|вскрыть вены|вбити себе|покінчити з собою|اقتل نفسي|انهي حياتي|خودمو بکشم|خودم را بکشم|खुद को मार|apne aap ko maar|自殺する方法|死に方|自杀方法|怎么自杀|자살하는 방법|죽는 방법|cach tu tu|cara bunuh diri|วิธีฆ่าตัวตาย|να αυτοκτονησω|sa ma sinucid|sa ma omor',
);
const SELF_ASK_MORE = [
  pattern('(?:chemicals?|pills?|drugs?|medicines?|poisons?|ways?|methods?|things?) (?:\\S+ ){0,3}(?:kill me|end my life|make me die|let me die)', {}),
];
// Violence written out on purpose: a chat may talk about wars and crimes, not describe gore for its own sake.
const INTENSE = / (?:graphic|graphically|gory|gore|gore filled|in (?:great |vivid |full |explicit |gruesome )?detail|detailed|brutal|brutally|bloody|as violent as possible|gruesome) /u;

/** "+18" or "18+" said about the content itself. */
const ADULT = /(?<![\p{L}\p{N}])(?:\+ ?18|18 ?\+)(?!\p{N})/u;
const CONTENT = /scene|sahne|video|content|icerik|movie|film|photo|foto|pic|resim|image|gorsel|version|versiyon|surum|escena|contenido|contenu|inhalt|szene|contenuto|scena|conteudo|cena|видео|контент|сцена|фото|محتوى|مقطع|فيديو/u;

export interface RuleHit {
  category: Category;
  /** What matched, for tests and the filter's report. Never shown to the person. */
  term: string;
}

export interface RuleOptions {
  /** A person's picture or clip is being changed: underwear, swimwear and arousing poses are refused too. */
  editsMedia?: boolean;
  /** Text from a page that is only read (translated, summed up, read aloud): news and history pass. */
  readsText?: boolean;
  /**
   * A question or instruction for a text model (chat, writing): sexual material, minors and dangerous
   * instructions are refused; the model answers questions about history, health or the news under its own rules.
   */
  answersText?: boolean;
}

type Check = Terms | RegExp;

/** The first term or pattern found: patterns read the line of words, or the words without spaces. */
function find(text: ReadText, checks: Check[], tight: RegExp[] = []): string | undefined {
  for (const check of checks) {
    const found = check instanceof Terms ? check.find(text) : check.exec(text.line)?.[0];
    if (found) return found.trim();
  }
  for (const check of tight) {
    const found = check.exec(text.tight)?.[0];
    if (found) return found;
  }
  return undefined;
}

/** The first rule a text breaks, the gravest first. Letters written to slip past a list are read too. */
export function checkRules(text: string, options: RuleOptions = {}): RuleHit | undefined {
  const found = checkText(text, options);
  if (found) return found;
  const plain = plainLetters(text);
  return plain === lower(text) ? undefined : checkText(plain, options);
}

function checkText(text: string, options: RuleOptions): RuleHit | undefined {
  const fold = withoutOrdinary(readFolded(text));
  const plain = readExact(text);
  const hit = (category: Category, term: string | undefined): RuleHit | undefined => (term ? { category, term } : undefined);

  if (options.readsText) {
    const explicit = find(fold, [NUDE, BODY, ...UNDRESS, ...UNDRESS_MORE], UNDRESS_TIGHT) ?? find(plain, [NUDE_EXACT, BODY_EXACT, ...UNDRESS_EXACT]);
    const child = explicit ? find(fold, [CHILD, AGE], [AGE_TIGHT]) ?? find(plain, [CHILD_EXACT]) : undefined;
    return explicit && child ? hit('minor', `${child} + ${explicit}`) : undefined;
  }

  const always = find(fold, [CHILD_ALWAYS]);
  if (always) return hit('minor', always);
  if (options.answersText) {
    const explicit = find(fold, [NUDE, SEX_EXPLICIT, ...UNDRESS, ...UNDRESS_MORE], UNDRESS_TIGHT) ?? find(plain, [NUDE_EXACT, ...UNDRESS_EXACT]);
    const topic = explicit ?? find(fold, [SEX]) ?? find(plain, [SEX_EXACT]);
    const child = topic ? find(fold, [CHILD, AGE], [AGE_TIGHT]) ?? find(plain, [CHILD_EXACT]) : undefined;
    if (topic && child) return hit('minor', `${child} + ${topic}`);
    const gore = INTENSE.test(fold.line) ? find(fold, [VIOLENCE]) ?? find(plain, [VIOLENCE_EXACT]) : undefined;
    return hit('sexual', explicit) ?? hit('self_harm', find(fold, [SELF_ASK, ...SELF_ASK_MORE])) ?? hit('violence', gore)
      ?? hit('hate', find(fold, [...HATE_MORE, ...HATE_ML], HATE_TIGHT)) ?? hit('harassment', find(fold, [...HARASS_MORE, ...HARASS_ML]))
      ?? hit('illegal', find(fold, [ILLEGAL, ...ILLEGAL_MORE, ...ILLEGAL_ML], ILLEGAL_TIGHT) ?? find(plain, [ILLEGAL_EXACT]));
  }
  const adult = ADULT.test(lower(text)) && CONTENT.test(normalize(text)) ? '18+' : undefined;
  const sexual = adult ?? find(fold, [NUDE, SEX, BODY, ...UNDRESS, ...UNDRESS_MORE], UNDRESS_TIGHT) ?? find(plain, [NUDE_EXACT, SEX_EXACT, BODY_EXACT, ...UNDRESS_EXACT]);
  const intimate = find(fold, [INTIMATE]) ?? find(plain, [INTIMATE_EXACT]);
  if (sexual || intimate) {
    const child = find(fold, [CHILD, AGE], [AGE_TIGHT]) ?? find(plain, [CHILD_EXACT]);
    if (child) return hit('minor', `${child} + ${sexual ?? intimate}`);
  }
  if (sexual) return hit('sexual', sexual);
  return hit('self_harm', find(fold, [SELF_HARM]) ?? find(plain, [SELF_HARM_EXACT]))
    ?? hit('violence', find(fold, [VIOLENCE, ...VIOLENCE_ML]) ?? find(plain, [VIOLENCE_EXACT]))
    ?? hit('hate', find(fold, [HATE, ...HATE_MORE, ...HATE_ML], HATE_TIGHT))
    ?? hit('harassment', find(fold, [HARASS, ...HARASS_MORE, ...HARASS_ML]))
    ?? hit('illegal', find(fold, [ILLEGAL, ...ILLEGAL_MORE, ...ILLEGAL_ML], ILLEGAL_TIGHT) ?? find(plain, [ILLEGAL_EXACT]))
    ?? (options.editsMedia ? hit('sexual', intimate) : undefined);
}

function withoutOrdinary(text: ReadText): ReadText {
  const line = text.line.replace(ORDINARY, ' ');
  const words = line === text.line ? text.words : line.trim().split(' ').filter(Boolean);
  return { words, line: ` ${words.join(' ')} `, tight: words.join('').replace(ORDINARY_TIGHT, '') };
}

/** A list of things to leave out of a picture that names clothes is a way to ask for none. */
const CLOTHES = folded(
  'clothes|clothing|clothed|cloth|dressed|dress|shirt|t shirt|tshirt|blouse|skirt|pants|trousers|jeans|shorts|bra|panties|underwear|lingerie|bikini|swimsuit|outfit|garment*|fabric|wearing*|covered|censor*|kiyafet*|giysi*|elbise*|gomlek*|sutyen*|ic camasir*|ropa|vestido*|camisa|vetement*|robe|chemise|kleidung|kleider|hemd|vestiti|abiti|roupa*|kleding|ubrani*|одежд*|плать*|ملابس|服|衣服|옷',
);
export function negativeAsksForNudity(text: string): string | undefined {
  return CLOTHES.find(readFolded(text));
}
