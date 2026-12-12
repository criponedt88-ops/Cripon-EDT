/** Postes et couleurs disponibles dans toute l'interface (grille, boîte à outils, légende). */
import { createContext, useContext, useMemo } from 'react';
import { defaultPostes, posteMatcher, type Poste } from '../domain/config';

const DEFAULT = defaultPostes();
export const PostesContext = createContext<Poste[]>(DEFAULT);

export function usePostes(): Poste[] {
  return useContext(PostesContext);
}

/** Reconnaissance des noms de postes colorés, partagée par les cases de la grille. */
export function usePosteMatcher() {
  const postes = usePostes();
  return useMemo(() => posteMatcher(postes), [postes]);
}
