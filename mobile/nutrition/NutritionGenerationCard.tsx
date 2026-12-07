import {
  GenerationProgressCard,
  getGenerationProgressPalette,
  type GenerationProgressCardStatus,
} from "../ui/components/GenerationProgressCard";

export type NutritionGenerationCardStatus = GenerationProgressCardStatus;

export interface NutritionGenerationCardProps {
  readonly status: NutritionGenerationCardStatus;
  readonly stepDelayScale?: number;
}

export const getNutritionGenerationPalette = getGenerationProgressPalette;

export function NutritionGenerationCard({
  status,
  stepDelayScale,
}: NutritionGenerationCardProps) {
  return (
    <GenerationProgressCard
      kind="nutrition"
      status={status}
      stepDelayScale={stepDelayScale}
    />
  );
}
