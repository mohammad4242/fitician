export const trainingGoalOrder = [
  "lose_weight",
  "gain_weight",
  "fat_loss",
  "build_muscle",
  "body_recomposition",
] as const;

export type TrainingGoalOption = (typeof trainingGoalOrder)[number];

export interface GoalIconLayer {
  readonly d: string;
  readonly stroke: string;
  readonly fill?: string;
  readonly strokeWidth?: number;
  readonly glow?: boolean;
}

export const trainingGoalIcons: Record<TrainingGoalOption, {
  readonly glowColor: string;
  readonly layers: readonly GoalIconLayer[];
}> = {
  lose_weight: {
    glowColor: "#42f0db",
    layers: [
      {
        d: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18",
        fill: "rgba(66, 240, 219, 0.08)",
        glow: true,
        stroke: "#42f0db",
        strokeWidth: 1.75,
      },
      {
        d: "M12 7.5v8.5m0 0-3.5-3.5M12 16l3.5-3.5",
        glow: true,
        stroke: "#72f9e9",
        strokeWidth: 1.9,
      },
    ],
  },
  gain_weight: {
    glowColor: "#ff9b3d",
    layers: [
      {
        d: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18",
        fill: "rgba(255, 155, 61, 0.08)",
        glow: true,
        stroke: "#ff9b3d",
        strokeWidth: 1.75,
      },
      {
        d: "M12 16.5V8m0 0-3.5 3.5M12 8l3.5 3.5",
        glow: true,
        stroke: "#ffb56b",
        strokeWidth: 1.9,
      },
    ],
  },
  fat_loss: {
    glowColor: "#ff5c45",
    layers: [
      {
        d: "M12 2.5C12 2.5 18.5 8.2 18.5 14.2C18.5 18 15.6 21 12 21C8.4 21 5.5 18 5.5 14.2C5.5 11.4 7.1 8.8 8.8 7C9.1 8.5 9.8 9.6 10.6 10.2C10.3 7.5 11 4.8 12 2.5Z",
        fill: "rgba(255, 77, 77, 0.12)",
        glow: true,
        stroke: "#ff4d4d",
        strokeWidth: 1.75,
      },
      {
        d: "M12.2 11.2C12.2 11.2 15 13.6 15 16C15 17.7 13.7 19 12 19C10.3 19 9 17.7 9 16C9 14.7 9.8 13.5 10.7 12.7C11 13.4 11.4 13.8 11.8 14C11.7 12.9 11.9 12 12.2 11.2Z",
        fill: "rgba(255, 160, 51, 0.16)",
        stroke: "#ffa033",
        strokeWidth: 1.6,
      },
    ],
  },
  build_muscle: {
    glowColor: "#ffd257",
    layers: [
      {
        d: "M6.5 19.5H17.5C19 19.5 20 18.2 20 16.5C20 14 18.8 11.8 16.8 10.8C15.1 10 13 10.5 11.8 11.8L9.8 8.2C10.4 7.7 10.6 6.8 10.1 6.1C9.5 5.3 8.3 5.2 7.4 5.7L5.8 6.7C5 7.2 4.7 8.2 5 9.1L6.2 13.2C5.2 14.5 4.8 16.2 5.2 17.8C5.4 18.8 5.9 19.5 6.5 19.5Z",
        fill: "rgba(255, 210, 87, 0.1)",
        glow: true,
        stroke: "#ffd257",
        strokeWidth: 1.75,
      },
      {
        d: "M11.8 14.8C13 13.5 15 13.3 16.4 14.3",
        stroke: "#ffe494",
        strokeWidth: 1.5,
      },
    ],
  },
  body_recomposition: {
    glowColor: "#42f0db",
    layers: [
      {
        d: "M6.5 6.5C6.5 6.5 10.2 9.8 10.2 13.5C10.2 16.2 8.6 18.2 6.3 18.2C4 18.2 2.2 16.2 2.2 13.5C2.2 11.7 3.2 10 4.3 8.9C4.5 9.8 4.9 10.5 5.5 10.9C5.3 9.3 5.8 7.8 6.5 6.5Z",
        fill: "rgba(255, 94, 58, 0.12)",
        stroke: "#ff6b3d",
        strokeWidth: 1.65,
      },
      {
        d: "M15.2 18.2H20.6C21.7 18.2 22.5 17.2 22.5 15.9C22.5 14 21.6 12.4 20.2 11.7C19.1 11.1 17.8 11.4 16.9 12.2L15.8 9.6C16.2 9.2 16.3 8.5 15.9 8C15.5 7.4 14.6 7.4 14.1 7.8L13.4 8.5C13 8.9 12.9 9.5 13.1 10.1L14 13.2C13.5 14.1 13.3 15.4 13.7 16.7C13.9 17.5 14.4 18.2 15.2 18.2Z",
        fill: "rgba(255, 210, 87, 0.1)",
        stroke: "#ffd257",
        strokeWidth: 1.65,
      },
      {
        d: "M11.6 2.2v4M9.6 4.2h4M4.5 20.4Q12 22.4 19.5 20.4",
        glow: true,
        stroke: "#42f0db",
        strokeWidth: 1.75,
      },
    ],
  },
};
