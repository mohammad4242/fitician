import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaFrame } from "react-native-safe-area-context";

import { AppIcon } from "../../ui/components";
import { fiticianDirectionalIconName } from "../../ui/icons";
import { fiticianTokens } from "../../ui/tokens";
import { publicOnboardingStyles as styles } from "./publicOnboardingStyles";

export interface PublicQuestionFrameProps {
  readonly activeStage: number;
  readonly children: ReactNode;
  readonly compact?: boolean;
  readonly description?: string;
  readonly onBack: () => void;
  readonly onRegisterBack?: (handler: () => void) => () => void;
  readonly progressLabel: string;
  readonly question: number;
  readonly stageLabel: string;
  readonly stages: readonly string[];
  readonly title: string;
  readonly totalQuestions: number;
  readonly footer?: ReactNode;
  readonly hideStageTrack?: boolean;
  readonly testID?: string;
  readonly variant?: "default" | "trainingDays";
}

export function PublicQuestionFrame({
  activeStage,
  children,
  compact = false,
  description,
  footer,
  hideStageTrack = false,
  onBack,
  onRegisterBack,
  progressLabel,
  question,
  stageLabel,
  stages,
  testID,
  title,
  totalQuestions,
  variant = "default",
}: PublicQuestionFrameProps) {
  const { height } = useSafeAreaFrame();
  const percentage = `${Math.max(0, Math.min(100, ((question + 1) / totalQuestions) * 100))}%`;
  const isTrainingDays = variant === "trainingDays";

  const backRef = useRef(onBack);
  useLayoutEffect(() => {
    backRef.current = onBack;
  }, [onBack]);
  useLayoutEffect(() => onRegisterBack?.(() => backRef.current()), [onRegisterBack]);

  return (
    <View
      accessibilityLabel={stageLabel}
      style={[
        styles.question,
        { minHeight: Math.max(0, height - 160) },
        compact && styles.compactQuestion,
        isTrainingDays && styles.trainingDaysQuestion,
      ]}
      testID={testID}
    >
      {isTrainingDays ? (
        <View
          accessibilityLabel={progressLabel}
          accessibilityRole="progressbar"
          accessibilityValue={{ max: totalQuestions, min: 1, now: question + 1 }}
          style={styles.trainingDaysProgressBlock}
        >
          <View style={styles.trainingDaysTopRow}>
            <Text style={styles.trainingDaysProgressLabel}>{progressLabel}</Text>
            {!onRegisterBack && (
              <Pressable
                accessibilityLabel="برگشت"
                accessibilityRole="button"
                onPress={onBack}
                style={styles.trainingDaysBackButton}
              >
                <AppIcon color={fiticianTokens.colors.mist} name={fiticianDirectionalIconName("back")} size={18} />
              </Pressable>
            )}
          </View>
          <View style={styles.trainingDaysProgressBar}>
            <View style={[styles.trainingDaysProgressFill, { width: percentage as `${number}%` }]} />
          </View>
        </View>
      ) : (
        <>
          {!onRegisterBack && (
            <Pressable
              accessibilityLabel="بازگشت"
              accessibilityRole="button"
              onPress={onBack}
              style={styles.backButton}
            >
              <AppIcon color={fiticianTokens.colors.mist} name={fiticianDirectionalIconName("back")} size={20} />
            </Pressable>
          )}
          {!hideStageTrack ? (
            <View accessibilityLabel={stageLabel} style={styles.stageRow}>
              {stages.map((stage, index) => {
                const complete = index < activeStage;
                const active = index === activeStage;
                return (
                  <View key={stage} style={styles.stageItem}>
                    <View
                      style={[
                        styles.stageMarker,
                        active && styles.stageMarkerActive,
                        complete && styles.stageMarkerComplete,
                      ]}
                    >
                      <Text
                        style={[
                          styles.stageMarkerText,
                          active && styles.stageMarkerTextActive,
                          complete && styles.stageMarkerTextComplete,
                        ]}
                      >
                        {complete ? "✓" : index + 1}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.stageLabel,
                        active && styles.stageLabelActive,
                        complete && styles.stageLabelComplete,
                      ]}
                    >
                      {stage}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}
          <View
            accessibilityLabel={progressLabel}
            accessibilityRole="progressbar"
            accessibilityValue={{ max: totalQuestions, min: 1, now: question + 1 }}
            style={styles.progressStack}
          >
            <Text style={styles.progressLabel}>{progressLabel}</Text>
            <View style={styles.progressBar}>
              <View style={[styles.progressFill, { width: percentage as `${number}%` }]} />
            </View>
          </View>
        </>
      )}
      <Text
        accessibilityRole="header"
        style={[
          styles.questionTitle,
          compact && styles.compactQuestionTitle,
          isTrainingDays && styles.trainingDaysTitle,
          isTrainingDays && height < 760 && styles.trainingDaysTitleShort,
        ]}
      >
        {title}
      </Text>
      {description ? <Text style={styles.questionDescription}>{description}</Text> : null}
      <View style={styles.questionForm}>
        {children}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </View>
    </View>
  );
}

export interface PublicChoiceOption {
  readonly description?: string;
  readonly icon?: React.ComponentProps<typeof AppIcon>["name"];
  readonly label: string;
  readonly layout?: "default" | "sex";
  readonly selectionRole?: "checkbox" | "radio";
  readonly value: string;
}

export function PublicChoiceCard({
  description,
  disabled = false,
  icon,
  layout = "default",
  label,
  onPress,
  selectionRole = "radio",
  selected,
}: PublicChoiceOption & {
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly selected: boolean;
}) {
  const isSexLayout = layout === "sex";
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole={selectionRole}
      accessibilityState={selectionRole === "checkbox" ? { checked: selected, disabled } : { disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.choiceCard,
        !icon && styles.choiceCardCentered,
        isSexLayout && styles.sexChoiceCard,
        selected && styles.choiceCardSelected,
        disabled && styles.choiceCardDisabled,
      ]}
    >
      {icon ? (
        <View style={[styles.choiceIcon, isSexLayout && styles.sexChoiceIcon, selected && styles.choiceIconSelected]}>
          <AppIcon
            color={selected ? fiticianTokens.colors.canvas : fiticianTokens.colors.aqua}
            name={icon}
            size={22}
          />
        </View>
      ) : null}
      <View style={[styles.choiceContent, !icon && styles.choiceContentCentered, isSexLayout && styles.sexChoiceContent]}>
        <Text style={[styles.choiceLabel, !icon && styles.choiceLabelCentered, isSexLayout && styles.sexChoiceLabel]}>{label}</Text>
        {description ? <Text style={styles.choiceDescription}>{description}</Text> : null}
      </View>
    </Pressable>
  );
}
