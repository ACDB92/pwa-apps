// Tes parties Lichess, par son API publique (lichess.org/api) : comme pour chess.com, pas de clé, pas de
// compte à relier, pas de serveur. Elle rend une partie par ligne (NDJSON), la plus récente d'abord.
// ⚠️ Fair play : `ongoing=false` et `finished=true` — des parties terminées, rien d'autre.
//
// Une partie prend ici la même forme que dans chesscom.js : le reste de l'app ne voit pas la différence.

import { normaliserPseudo, trier, PARTIES_MAX } from './chesscom.js';

const RACINE = 'https://lichess.org/api/games/user';
const MOIS = 31 * 24 * 3_600_000;
const CADENCES = {
  ultraBullet: 'ultra-éclair', bullet: 'éclair', blitz: 'blitz', rapid: 'rapide', classical: 'longue', correspondence: 'par correspondance',
};
// Le vocabulaire de chess.com, que `issueFr` sait dire. `draw` ne précise pas pourquoi : « nulle », sans plus.
const DEFAITES = { mate: 'checkmated', resign: 'resigned', outoftime: 'timeout', timeout: 'abandoned' };
const NULLES = { stalemate: 'stalemate', outoftime: 'timevsinsufficient', insufficientMaterialClaim: 'insufficient' };
const SANS_PARTIE = new Set(['created', 'started', 'aborted', 'noStart', 'unknownFinish']);

const nomDe = joueur => joueur.user?.name ?? joueur.name ?? 'Anonyme';

// null quand on ne sait pas relire : variante, position de départ imposée, partie annulée ou en cours,
// partie contre l'ordinateur, ou partie où le pseudo ne joue pas.
export function partieJouable(partie, pseudo) {
  const toi = normaliserPseudo(pseudo);
  if (partie?.variant !== 'standard' || partie.initialFen || !partie.pgn || !partie.moves) return null;
  if (SANS_PARTIE.has(partie.status)) return null;
  const { white, black } = partie.players ?? {};
  if (!white || !black || white.aiLevel || black.aiLevel) return null;
  const est = joueur => (joueur.user?.id ?? joueur.user?.name)?.toLowerCase() === toi;
  const couleur = est(white) ? 'w' : est(black) ? 'b' : null;
  if (!couleur) return null;
  const [moi, lui] = couleur === 'w' ? [white, black] : [black, white];
  const gagnant = partie.winner?.[0];   // 'w', 'b', ou rien pour une nulle
  return {
    site: 'lichess', uuid: `lichess:${partie.id}`, url: `https://lichess.org/${partie.id}`, pgn: partie.pgn, couleur,
    fin: new Date(partie.lastMoveAt ?? partie.createdAt ?? 0),
    cadence: CADENCES[partie.speed] ?? partie.speed,
    adversaire: nomDe(lui), sonElo: lui.rating, tonElo: moi.rating,
    tonIssue: !gagnant ? NULLES[partie.status] ?? 'draw' : gagnant === couleur ? 'win' : DEFAITES[partie.status] ?? partie.status,
    score: gagnant === 'w' ? '1-0' : gagnant === 'b' ? '0-1' : '1/2-1/2',
  };
}

// Les dernières parties jouables de `pseudo`, `max` au plus.
export async function chargerParties(pseudo, { max = PARTIES_MAX, recuperer = (...a) => fetch(...a) } = {}) {
  return trier(await lireParties(pseudo, { nombre: 2 * max, recuperer })).slice(0, max);
}

// Les parties à dépouiller pour les exercices : même contrat que dans chesscom.js. Lichess débite 25
// parties par seconde : on n'en demande que de quoi dépasser celles déjà lues, le double pour laisser de
// la place à celles qu'on écarte.
export async function partiesAAnalyser(pseudo, { deja = new Set(), mois = 2, max = Infinity, maintenant = Date.now(), recuperer = (...a) => fetch(...a) } = {}) {
  const lues = [...deja].filter(id => id.startsWith('lichess:')).length;
  const parties = await lireParties(pseudo, {
    nombre: 2 * (lues + max), depuis: mois === Infinity ? null : maintenant - mois * MOIS, recuperer,
  });
  return trier(parties.filter(p => !deja.has(p.uuid))).slice(0, max);
}

async function lireParties(pseudo, { nombre, depuis = null, recuperer }) {
  const toi = normaliserPseudo(pseudo);
  const options = new URLSearchParams({
    pgnInJson: 'true', clocks: 'true', ongoing: 'false', finished: 'true',
    perfType: Object.keys(CADENCES).join(','),   // les cadences classiques : aucune variante
  });
  if (Number.isFinite(nombre)) options.set('max', nombre);
  if (depuis) options.set('since', depuis);
  let reponse;
  let texte;
  try {
    reponse = await recuperer(`${RACINE}/${encodeURIComponent(toi)}?${options}`, { headers: { Accept: 'application/x-ndjson' } });
    if (reponse.ok) texte = await reponse.text();
  } catch {
    throw new Error('Lichess est injoignable : vérifie ta connexion.');
  }
  // Lichess répond aussi 404 à ce qu'il prend pour un robot : le pseudo n'est pas forcément en cause.
  if (reponse.status === 404) throw new Error(`Pseudo inconnu sur Lichess, ou lecture refusée par le site : ${pseudo}`);
  if (reponse.status === 429) throw new Error('Lichess demande une pause : réessaie dans une minute.');
  if (!reponse.ok) throw new Error(`Lichess ne répond pas (${reponse.status}).`);
  try {
    return texte.split('\n').filter(ligne => ligne.trim()).map(ligne => partieJouable(JSON.parse(ligne), toi)).filter(Boolean);
  } catch {
    throw new Error('Lichess a répondu quelque chose d’illisible.');
  }
}
