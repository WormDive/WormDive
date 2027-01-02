// What the words beside a number say that it is. In many languages, and by meaning where none of the words is known. What is not clear stays unknown.
const { fold } = require('./screen-keys.cjs');
const { meant, closenessOf, theSense } = require('./nearest.cjs');

// watch: when a limit matters, so that the AI should hear of it.
// hurts: less of it is no price that somebody paid.
const WORDS = [
  { kind: 'clock', words: 'time timer clock countdown duration zeit uhr dauer tiempo reloj temps tempo duree durata время 时间 時間 시간' },
  { kind: 'points', words: 'score points kills hits eliminations goals punkte punktzahl treffer tore puntos puntuacion aciertos pontos punti punteggio очки счет 得分 分数 スコア 得点 점수' },
  { kind: 'stock', watch: 'low', words: 'ammo ammunition bullets arrows shells magazine munition kugeln pfeile municion balas munitions balles municao munizioni патроны стрелы 弹药 彈藥 弾薬 弾 탄약' },
  { kind: 'stock', words: 'gold silver coins coin money cash dollars bucks currency tokens wallet purse bank balance credits gems gem diamond diamonds ruby rubies emeralds crystals shards dust souls wood planks bricks stone iron metal ore minerals oil food seeds scrap parts supplies keys bombs grenades rockets materials resources potion potions tickets budget funds geld munzen edelsteine eisen nahrung guthaben kontostand holz stein vorrat oro plata gemas hierro comida materiales monedas dinero saldo madera piedra recursos argent pieces gemmes fer nourriture solde bois pierre ressources moedas dinheiro ouro madeira monete soldi denaro legno pietra ferro munten goud hout zloto monety pieniadze guld pengar деньги монеты золото баланс дерево камень бюджет 金币 金幣 金貨 お金 木材 石材 余额 預算 预算 所持金 残高 コイン 골드 코인 돈 목재 잔액 예산' },
  { kind: 'limit', watch: 'full', words: 'bag backpack inventory storage capacity slots tasche rucksack inventar lager speicher kapazitat speicherplatz bolsa mochila inventario almacenamiento capacidad sac inventaire stockage capacite zaino spazio сумка рюкзак инвентарь хранилище 背包 容量 持ち物 가방 인벤토리 저장' },
  { kind: 'limit', words: 'mana energy stamina fuel battery energie ausdauer treibstoff akku energia resistencia combustible bateria carburant batterie мана энергия топливо батарея 法力 能量 体力 魔力 마나 에너지' },
  { kind: 'limit', hurts: true, words: 'health life lives shield armor leben gesundheit schild rustung salud vida vidas escudo armadura sante vie vies bouclier armure saude salute scudo здоровье жизни щит броня 生命 护甲 체력' },
  { kind: 'progress', watch: 'up', words: 'level lvl lv stufe nivel niveau livello уровень 等级 等級 レベル 레벨' },
  { kind: 'progress', watch: 'done', words: 'progress percent complete completed steps step fortschritt prozent schritt schritte progreso paso pasos progres etape etapes progresso passo passos шаг шаги прогресс 进度 步骤 進捗 진행' },
  { kind: 'progress', words: 'xp exp experience unread erfahrung ungelesen ungelesene experiencia leidos lus experience esperienza опыт непрочитанные 经验 未读 経験値 未読 경험치 읽지' },
  // Close in meaning to some of these, and still something else
  { kind: null, words: 'deaths losses errors temperature speed volume price cost page date year version size rank round wave lap fps ping accuracy' },
].map(({ words, ...one }) => ({ ...one, words: words.split(' ') }));
// The best of earlier times is none of the amounts of now.
const RECORD = new Set('high highest best record rekord bester beste mejor maximo meilleur migliore melhor рекорд max maximum'.split(' '));
// Only letters with signs on them lose those. A Korean letter would lose most of itself.
const simple = (text) => [...String(text ?? '')].map((one) => one < '⺀' ? fold(one) : one).join('');
const CLOSE = 0.8, CLEARLY = 0.15;
const known = new Map();

// { kind, watch } by the words beside a number, or null.
function kindByWords(label) {
  const sense = !!theSense(), key = (sense ? '+' : '-') + label;
  if (known.has(key)) return known.get(key);
  const words = simple(label).match(/[\p{L}\p{M}]+/gu) ?? [], folded = simple(label);
  let found = null;
  if (!words.some((word) => RECORD.has(word))) {
    // Some languages write without spaces.
    const fits = WORDS.filter((row) => row.words.some((word) => words.includes(word) || word > '⺀' && folded.includes(word)));
    // “Time left” is a clock. With any other two meanings nobody knows.
    found = fits.some(({ kind }) => !kind) ? null : fits[0]?.kind === 'clock' || fits.length === 1 ? fits[0] : null;
    if (!fits.length && label && sense) {
      const near = WORDS.map((row) => ({ row, far: Math.max(...row.words.filter((word) => /^[a-z]+$/.test(word)).map((word) => closenessOf(meant(label), meant(word)))) })).sort((a, b) => b.far - a.far);
      if (near[0].far > CLOSE && near[0].far - near.find(({ row }) => row.kind !== near[0].row.kind).far > CLEARLY) found = near[0].row.kind ? near[0].row : null;
    }
  }
  const made = found?.kind ? { kind: found.kind, ...(found.watch && { watch: found.watch }), ...(found.hurts && { hurts: true }) } : null;
  if (known.size > 2000) known.clear();
  known.set(key, made);
  return made;
}

// What somebody has and spends: gold, ammunition, energy. Less of it is no loss, because something was got or done for it.
const isStock = ({ label } = {}) => { const found = kindByWords(label ?? ''); return found?.kind === 'stock' || found?.kind === 'limit' && !found.hurts && !found.watch; };

module.exports = { kindByWords, isStock, simple };
