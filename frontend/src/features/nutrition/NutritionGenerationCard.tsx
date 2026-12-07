import {
  GenerationProgressCard,
  type GenerationProgressCardStatus,
} from "../../shared/GenerationProgressCard";

export type NutritionGenerationCardStatus = GenerationProgressCardStatus;

export interface NutritionGenerationCardProps {
  readonly language?: "fa" | "en";
  readonly status: NutritionGenerationCardStatus;
  readonly stepDelayScale?: number;
}

export function NutritionGenerationCard({
  language = "fa",
  status,
  stepDelayScale,
}: NutritionGenerationCardProps) {
  return (
    <GenerationProgressCard
      kind="nutrition"
      language={language}
      status={status}
      stepDelayScale={stepDelayScale}
    />
  );
}
