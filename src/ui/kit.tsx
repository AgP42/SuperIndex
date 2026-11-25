// Small e-ink UI kit: black on white, thick borders, invert when on.
import React, {useEffect, useRef, useState} from 'react';
import {
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type TextInputProps,
} from 'react-native';
import {C, useSizes} from './theme';

export function Btn(props: {
  label: string;
  onPress: () => void;
  on?: boolean;
  disabled?: boolean;
  grow?: boolean;
}): React.JSX.Element {
  const z = useSizes();
  const on = props.on === true && !props.disabled;
  return (
    <TouchableOpacity
      disabled={props.disabled}
      onPress={props.onPress}
      style={{
        minHeight: z.touch,
        flexGrow: props.grow ? 1 : 0,
        paddingHorizontal: z.pad,
        borderWidth: 2,
        borderColor: props.disabled ? C.faint : C.line,
        borderRadius: z.radius,
        backgroundColor: on ? C.chipOn : C.bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text
        style={{
          fontSize: z.font,
          fontWeight: '700',
          color: props.disabled ? C.faint : on ? C.chipOnText : C.fg,
        }}
        numberOfLines={1}>
        {props.label}
      </Text>
    </TouchableOpacity>
  );
}

export function Chip(props: {
  label: string;
  on: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const z = useSizes();
  return (
    <TouchableOpacity
      onPress={props.onPress}
      style={{
        minHeight: z.touch - 6,
        paddingHorizontal: z.pad,
        marginRight: 6,
        marginBottom: 6,
        borderWidth: 2,
        borderColor: C.line,
        borderRadius: z.radius,
        backgroundColor: props.on ? C.chipOn : C.chipOff,
        justifyContent: 'center',
      }}>
      <Text
        style={{
          fontSize: z.small + 1,
          fontWeight: props.on ? '700' : '400',
          color: props.on ? C.chipOnText : C.chipOffText,
        }}>
        {props.label}
      </Text>
    </TouchableOpacity>
  );
}

// A row of mutually exclusive chips.
export function Choice<T extends string | number>(props: {
  options: ReadonlyArray<[T, string]>;
  value: T;
  onChange: (v: T) => void;
}): React.JSX.Element {
  return (
    <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
      {props.options.map(([v, label]) => (
        <Chip
          key={String(v)}
          label={label}
          on={v === props.value}
          onPress={() => props.onChange(v)}
        />
      ))}
    </View>
  );
}

export function Check(props: {
  label: string;
  on: boolean;
  onPress: () => void;
  hint?: string;
}): React.JSX.Element {
  const z = useSizes();
  return (
    <TouchableOpacity
      onPress={props.onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: z.touch - 6,
      }}>
      <View
        style={{
          width: z.font + 6,
          height: z.font + 6,
          borderWidth: 2,
          borderColor: C.line,
          marginRight: 10,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: props.on ? C.fg : C.bg,
        }}>
        {props.on && (
          <Text
            style={{
              color: C.bg,
              fontSize: z.small,
              fontWeight: '900',
              lineHeight: z.small + 2,
            }}>
            ✓
          </Text>
        )}
      </View>
      <Text style={{flex: 1, fontSize: z.font, color: C.fg}}>
        {props.label}
        {props.hint ? (
          <Text
            style={{color: C.dim, fontSize: z.small}}>{`  ${props.hint}`}</Text>
        ) : null}
      </Text>
    </TouchableOpacity>
  );
}

export function Field(
  props: TextInputProps & {onTouch?: () => void},
): React.JSX.Element {
  const z = useSizes();
  const {onTouch, style, ...rest} = props;
  return (
    <View onTouchStart={onTouch}>
      <TextInput
        autoCorrect={false}
        autoCapitalize="none"
        placeholderTextColor={C.dim}
        {...rest}
        style={[
          {
            minHeight: z.touch - 4,
            borderWidth: 2,
            borderColor: C.line,
            borderRadius: z.radius,
            paddingHorizontal: 10,
            paddingVertical: 4,
            fontSize: z.font,
            color: C.fg,
          },
          style,
        ]}
      />
    </View>
  );
}

// 1.3.6: a field whose text is saved once the typing pauses (and when it
// loses the focus): saving the settings at each key redrew the window and
// could drop letters typed fast.
export function SavedField(
  props: Omit<TextInputProps, 'value' | 'onChangeText'> & {
    value: string;
    onSave: (text: string) => void;
  },
): React.JSX.Element {
  const {value, onSave, ...rest} = props;
  const [text, setText] = useState(value);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(text);
  useEffect(() => {
    if (pending.current === null) {
      setText(value); // changed elsewhere
      latest.current = value;
    }
  }, [value]);
  const flush = (): void => {
    if (pending.current !== null) {
      clearTimeout(pending.current);
      pending.current = null;
      onSave(latest.current);
    }
  };
  useEffect(() => flush, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Field
      {...rest}
      value={text}
      onChangeText={t => {
        setText(t);
        latest.current = t;
        if (pending.current !== null) {
          clearTimeout(pending.current);
        }
        pending.current = setTimeout(flush, 600);
      }}
      onBlur={flush}
    />
  );
}

export function Section(props: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const z = useSizes();
  return (
    <View
      style={{
        paddingHorizontal: z.pad,
        paddingVertical: z.gap + 4,
        borderBottomWidth: 1,
        borderColor: C.faint,
      }}>
      <Text
        style={{
          fontSize: z.big,
          fontWeight: '700',
          color: C.fg,
          marginBottom: z.gap,
        }}>
        {props.title}
      </Text>
      {props.children}
    </View>
  );
}

// 1.3.14: a clear break between the parts of a long page (a thick rule and
// the part's name).
export function PartRule(props: {label: string}): React.JSX.Element {
  const z = useSizes();
  return (
    <View
      style={{
        marginTop: z.gap * 2,
        borderTopWidth: 4,
        borderColor: C.line,
        paddingHorizontal: z.pad,
        paddingTop: 6,
      }}>
      <Text
        style={{
          fontSize: z.small,
          fontWeight: '700',
          letterSpacing: 1.5,
          color: C.fg,
        }}>
        {props.label}
      </Text>
    </View>
  );
}

export function Label(props: {children: React.ReactNode}): React.JSX.Element {
  const z = useSizes();
  return (
    <Text
      style={{
        fontSize: z.small,
        color: C.dim,
        marginTop: z.gap,
        marginBottom: 4,
      }}>
      {props.children}
    </Text>
  );
}

// e-ink progress bar: a black fill in a framed track, no animation.
export function Progress(props: {frac: number}): React.JSX.Element {
  const f = Math.max(0, Math.min(1, props.frac));
  return (
    <View
      style={{
        height: 14,
        borderWidth: 2,
        borderColor: C.line,
        borderRadius: 3,
        overflow: 'hidden',
      }}>
      <View
        style={{
          width: `${Math.round(f * 100)}%`,
          height: '100%',
          backgroundColor: C.fg,
        }}
      />
    </View>
  );
}
