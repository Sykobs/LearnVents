import { createContext, useContext } from 'react';
import type { Reporter } from '../scenarios/simulatorTour';

export const TourContext = createContext<{ chapter: string; report: Reporter } | null>(null);
export const useTour = () => useContext(TourContext);
