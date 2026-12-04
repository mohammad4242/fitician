export const trainingLocationArtwork = { width: 1122, height: 1402 };

// Coordinates are anchored to the two panels in F-home-gym.webp, from the left edge.
export const trainingLocationChoices = [
  { value: "gym", start: "56%", top: "7.5%", width: "40%", height: "34%" },
  { value: "home", start: "49.5%", top: "44.7%", width: "46%", height: "32.3%" },
] as const;
