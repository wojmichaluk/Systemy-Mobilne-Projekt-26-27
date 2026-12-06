import React from 'react';
import { AlarmDismissGame } from '@/components/minigames/alarm-dismiss-game';
import { RunnerGame } from '@/components/minigames/runner';
import { Sudoku } from '@/components/minigames/sudoku';

export type MinigameProps = {
  onSuccess: () => void;
};

export type MinigameComponent = React.ComponentType<MinigameProps>;

export type MinigameDefinition = {
  id: string;
  title: string;
  description: string;
  Component: MinigameComponent;
};

export const MINIGAMES: MinigameDefinition[] = [
  {
    id: 'alarm',
    title: 'Pobudka',
    description: 'Sześć zadań, zanim budzik zamilknie.',
    Component: AlarmDismissGame,
  },
  {
    id: 'runner',
    title: 'Bieg',
    description: 'Bieg w 3D. Sterujesz gestami: boki, skok i ślizg.',
    Component: RunnerGame,
  },
  {
    id: 'sudoku',
    title: 'Sudoku',
    description: 'Uzupełnij planszę 4×4.',
    Component: Sudoku,
  },
];

export function getRandomMinigame(): MinigameComponent {
  const randomIndex = Math.floor(Math.random() * MINIGAMES.length);
  return MINIGAMES[randomIndex].Component;
}
