import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

interface Props {
  /** 0–1 */
  progress: number;
  size?: number;
  strokeWidth?: number;
  trackColor?: string;
  progressColor?: string;
  centerLabel: string;
  centerSubLabel?: string;
}

/** Circular progress ring built on react-native-svg, matching the app's existing Icon component approach. */
export default function ProgressRing({
  progress,
  size = 132,
  strokeWidth = 10,
  trackColor = '#E5E7EB',
  progressColor = '#4F46E5',
  centerLabel,
  centerSubLabel,
}: Props) {
  const clamped = Math.max(0, Math.min(1, progress));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped);

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={progressColor}
          strokeWidth={strokeWidth}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          rotation="-90"
          origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      <View style={styles.center} pointerEvents="none">
        <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit>{centerLabel}</Text>
        {!!centerSubLabel && <Text style={styles.subLabel}>{centerSubLabel}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { position: 'absolute', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  label: { fontSize: 24, fontWeight: '800', color: '#1F2937' },
  subLabel: { fontSize: 12, color: '#9CA3AF', marginTop: 3 },
});
