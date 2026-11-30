import React, {
  CSSProperties,
  ImgHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

/**
 * RN-style event payloads the shim hands to callbacks. Loosely typed on
 * purpose (this is a compatibility layer), but NAMED, so call sites get a
 * contextual type instead of an implicit-any error.
 */
export type LayoutChangeEvent = { nativeEvent: { layout: { x: number; y: number; width: number; height: number } } };
export type NativeScrollEvent = {
  contentOffset: { x: number; y: number };
  contentSize: { width: number; height: number };
  layoutMeasurement: { width: number; height: number };
};
export type NativeSyntheticEvent<T> = { nativeEvent: T; currentTarget?: unknown; target?: unknown };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GestureResponderEvent = any;

/**
 * Props every shim primitive accepts. The index signature keeps RN props the
 * shim silently ignores compiling; the named members give callbacks real
 * parameter types (without them every `(event) => …` was an implicit any).
 */
/**
 * forwardRef's PropsWithoutRef runs Omit<P, 'ref'> over AnyProps, and Omit on
 * an index-signature type drops every named member — so the exported
 * primitives are re-typed with the props intact.
 */
type ShimComponent<R> = React.ForwardRefExoticComponent<AnyProps & React.RefAttributes<R>>;

// A single object type (index signature + named members), NOT
// `Record<string, any> & {…}`: in an intersection the index signature's `any`
// absorbs the named member types, and callbacks lose their parameter types.
type AnyProps = {
  [key: string]: any;
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  onPressIn?: (event: GestureResponderEvent) => void;
  onPressOut?: (event: GestureResponderEvent) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onMomentumScrollEnd?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onScrollEndDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onFocus?: (event: React.FocusEvent<any>) => void;
  onBlur?: (event: React.FocusEvent<any>) => void;
  onChangeText?: (text: string) => void;
  onValueChange?: (value: any) => void;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  /** Heading level for accessibilityRole="header" (1 = page title). */
  'aria-level'?: number;
};
type StyleInput = CSSProperties | StyleInput[] | null | false | undefined;
type RNStyle = CSSProperties & {
  paddingHorizontal?: number | string;
  paddingVertical?: number | string;
  marginHorizontal?: number | string;
  marginVertical?: number | string;
  shadowColor?: string;
  shadowOffset?: { width?: number; height?: number };
  shadowOpacity?: number;
  shadowRadius?: number;
  elevation?: number;
};

function hexToRgba(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;
  let h = match[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * React Native style objects use shorthand/native-only properties
 * (paddingHorizontal, shadowColor, elevation, ...) that have no meaning as
 * plain CSS and were previously passed straight through to the DOM `style`
 * attribute, where the browser silently ignores them. That made every
 * paddingHorizontal, paddingVertical, marginHorizontal, marginVertical and
 * shadow style in the app a no-op on web. This translates them into real
 * CSS so RN-authored styles actually render.
 */
function translateRNStyle(style: RNStyle): CSSProperties {
  const {
    paddingHorizontal, paddingVertical,
    marginHorizontal, marginVertical,
    shadowColor, shadowOffset, shadowOpacity, shadowRadius, elevation,
    ...rest
  } = style;

  const out: CSSProperties = { ...rest };

  if (paddingHorizontal !== undefined) {
    if (out.paddingLeft === undefined) out.paddingLeft = paddingHorizontal;
    if (out.paddingRight === undefined) out.paddingRight = paddingHorizontal;
  }
  if (paddingVertical !== undefined) {
    if (out.paddingTop === undefined) out.paddingTop = paddingVertical;
    if (out.paddingBottom === undefined) out.paddingBottom = paddingVertical;
  }
  if (marginHorizontal !== undefined) {
    if (out.marginLeft === undefined) out.marginLeft = marginHorizontal;
    if (out.marginRight === undefined) out.marginRight = marginHorizontal;
  }
  if (marginVertical !== undefined) {
    if (out.marginTop === undefined) out.marginTop = marginVertical;
    if (out.marginBottom === undefined) out.marginBottom = marginVertical;
  }

  if (!out.boxShadow) {
    if (shadowColor) {
      const offsetX = shadowOffset?.width ?? 0;
      const offsetY = shadowOffset?.height ?? 0;
      const opacity = shadowOpacity ?? 1;
      const blur = shadowRadius ?? 0;
      out.boxShadow = `${offsetX}px ${offsetY}px ${blur}px ${hexToRgba(shadowColor, opacity)}`;
    } else if (elevation) {
      out.boxShadow = `0px ${Math.round(elevation / 2)}px ${elevation}px rgba(0, 0, 0, 0.2)`;
    }
  }

  // React Native's `lineHeight: 46` means "46 logical pixels" — an absolute
  // value, same units as fontSize. But CSS treats a bare numeric
  // line-height as a *unitless multiplier* of font-size, and React's DOM
  // style handling deliberately leaves lineHeight numbers unitless (it's on
  // React's own no-px whitelist). So `lineHeight: 46` at fontSize 38 was
  // silently computing to 46 * 38 = 1748px instead of 46px, blowing up the
  // line box for every Text that sets a numeric lineHeight.
  if (typeof out.lineHeight === 'number') {
    out.lineHeight = `${out.lineHeight}px` as unknown as CSSProperties['lineHeight'];
  }

  return out;
}

export function flattenStyle(style: StyleInput): CSSProperties | undefined {
  if (!style) return undefined;
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle).filter(Boolean));
  }
  return translateRNStyle(style as RNStyle);
}

function withPointerEvents(style: CSSProperties | undefined, pointerEvents: AnyProps['pointerEvents']) {
  if (!pointerEvents || pointerEvents === 'auto') return style;
  const cssValue = pointerEvents === 'box-none' || pointerEvents === 'box-only' ? 'none' : pointerEvents;
  return { ...style, pointerEvents: cssValue as CSSProperties['pointerEvents'] };
}

function omitNativeProps(props: AnyProps) {
  const {
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    activeOpacity,
    autoComplete,
    autoCapitalize,
    autoCorrect,
    blurOnSubmit,
    contentContainerStyle,
    contentContainerClassName,
    dataDetectorType,
    editable,
    enablesReturnKeyAutomatically,
    hitSlop,
    keyboardShouldPersistTaps,
    nativeID,
    numberOfLines,
    onSubmitEditing,
    onPress,
    onLongPress,
    pointerEvents,
    returnKeyType,
    showsHorizontalScrollIndicator,
    showsVerticalScrollIndicator,
    spellCheck,
    testID,
    textContentType,
    underlayColor,
    // RN-only props with no DOM meaning (web text is selectable by default);
    // forwarding them only produced React unknown-prop warnings.
    adjustsFontSizeToFit,
    allowFontScaling,
    minimumFontScale,
    onStartShouldSetResponder,
    selectable,
    textAlignVertical,
    ...rest
  } = props;

  // accessibilityState used to be dropped here, so no chip was ever announced
  // as selected, no radio as checked, no busy button as busy. Explicit aria-*
  // props in `rest` still win.
  const stateAria = accessibilityState ? ariaStateProps(accessibilityState, accessibilityRole) : {};

  return {
    // Whatever is left is forwarded to a DOM element. It stays loosely typed:
    // the named RN callback types on AnyProps (onScroll's RN payload, etc.)
    // would otherwise clash with the DOM's own handler signatures.
    // RN's nativeID is the DOM id (ConfirmDialog points aria-describedby at
    // one); forwarding it raw only produced a React unknown-prop warning.
    rest: { ...stateAria, ...(nativeID != null && rest.id == null ? { ...rest, id: nativeID } : rest) } as Record<string, any>,
    native: {
      accessibilityLabel,
      accessibilityRole,
      contentContainerClassName,
      contentContainerStyle,
      numberOfLines,
      onPress,
      pointerEvents,
      testID,
    },
  };
}

/**
 * RN role names that are not ARIA roles. RN's "header" is a heading, but
 * forwarding it verbatim produced role="header", which assistive tech ignores:
 * the admin shell had zero headings. A heading also needs a level; callers pass
 * `aria-level` (1 for the page title), otherwise it is a section heading (2).
 */
function ariaRoleProps(role: string | undefined, level: number | undefined) {
  if (!role) return {};
  if (role === 'header') return { role: 'heading', 'aria-level': level ?? 2 };
  if (role === 'image') return { role: 'img' };
  if (role === 'imagebutton') return { role: 'button' };
  if (role === 'adjustable') return { role: 'slider' };
  if (role === 'text' || role === 'none') return {};
  return { role };
}

/** Roles whose selection ARIA expresses with aria-selected. */
const SELECTABLE_ROLES = new Set(['tab', 'option', 'row', 'gridcell', 'columnheader', 'rowheader', 'treeitem']);
const CHECKABLE_ROLES = new Set(['radio', 'checkbox', 'switch', 'menuitemradio', 'menuitemcheckbox']);

/**
 * RN accessibilityState → ARIA. `selected` depends on the role: a tab is
 * aria-selected, a radio aria-checked, and a plain button (a filter chip) is a
 * toggle, aria-pressed — aria-selected on a <button> is ignored by readers.
 */
function ariaStateProps(state: Record<string, unknown>, role: string | undefined) {
  const out: Record<string, unknown> = {};
  if (state.disabled) out['aria-disabled'] = true;
  if (state.busy) out['aria-busy'] = true;
  if (typeof state.expanded === 'boolean') out['aria-expanded'] = state.expanded;
  if (state.checked != null) out['aria-checked'] = state.checked;
  if (typeof state.selected === 'boolean') {
    if (role && SELECTABLE_ROLES.has(role)) out['aria-selected'] = state.selected;
    else if (role && CHECKABLE_ROLES.has(role)) out['aria-checked'] ??= state.selected;
    else if (!role || role === 'button' || role === 'togglebutton') out['aria-pressed'] = state.selected;
  }
  return out;
}

function cx(...values: Array<string | undefined | false>) {
  return values.filter(Boolean).join(' ') || undefined;
}

/**
 * Bridges RN's `onLayout` to the web: measures the element with a
 * ResizeObserver and reports `{ nativeEvent: { layout: { x, y, width, height } } }`
 * on mount and whenever the box resizes. Without this, every onLayout-driven
 * measurement in the app (adaptive carousel heights, etc.) silently never fired.
 */
function useLayoutObserver(
  onLayout?: (event: { nativeEvent: { layout: { x: number; y: number; width: number; height: number } } }) => void,
) {
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;

  return useCallback((node: HTMLElement | null) => {
    if (!node || !onLayoutRef.current || typeof ResizeObserver === 'undefined') return undefined;
    const report = () => {
      onLayoutRef.current?.({
        nativeEvent: {
          layout: { x: node.offsetLeft, y: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight },
        },
      });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
}

function mergeRefs<T>(...refs: Array<React.Ref<T> | ((node: T | null) => void | (() => void)) | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === 'function') ref(node);
      else (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

/**
 * Arrow keys between the tabs of a tablist (WAI-ARIA tabs): ←/→ select the
 * previous/next tab, Home/End the first/last. Each tab stays a Tab stop as
 * before; the arrows are what keyboard and screen-reader users try first.
 */
const TAB_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);
function moveBetweenTabs(event: React.KeyboardEvent<HTMLElement>) {
  if (!TAB_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  const list = event.currentTarget;
  const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')).filter((tab) => (
    tab.closest('[role="tablist"]') === list
    && tab.getAttribute('aria-disabled') !== 'true'
    && !(tab as HTMLButtonElement).disabled
    // Not a tab hidden at this width (display: none).
    && tab.getClientRects().length > 0
  ));
  const current = tabs.findIndex((tab) => tab.contains(event.target as Node));
  if (current < 0 || tabs.length < 2) return;
  event.preventDefault();
  const last = tabs.length - 1;
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? last
      : event.key === 'ArrowRight' ? (current === last ? 0 : current + 1)
        : (current === 0 ? last : current - 1);
  tabs[next].focus();
  tabs[next].click();
}

function createBox(tag: keyof React.JSX.IntrinsicElements, defaultClassName?: string) {
  return React.forwardRef<HTMLElement, AnyProps>(function Box(props, ref) {
    const { rest, native } = omitNativeProps(props);
    const {
      children,
      className,
      disabled,
      href,
      onClick,
      onLayout,
      role,
      style,
      'aria-level': ariaLevel,
      ...domProps
    } = rest;

    const layoutRef = useLayoutObserver(onLayout);
    const roleProps = role ? { role, 'aria-level': ariaLevel } : ariaRoleProps(native.accessibilityRole, ariaLevel);
    const onKeyDown = (roleProps as { role?: string }).role === 'tablist'
      ? (event: React.KeyboardEvent<HTMLElement>) => {
          domProps.onKeyDown?.(event);
          if (!event.defaultPrevented) moveBetweenTabs(event);
        }
      : domProps.onKeyDown;

    const Element = tag as any;
    return (
      <Element
        {...domProps}
        aria-disabled={disabled || domProps['aria-disabled'] || undefined}
        aria-label={native.accessibilityLabel ?? domProps['aria-label']}
        data-testid={native.testID}
        ref={onLayout ? mergeRefs(ref, layoutRef) : ref}
        {...roleProps}
        onKeyDown={onKeyDown}
        style={withPointerEvents(flattenStyle(style), native.pointerEvents)}
        className={cx(defaultClassName, className)}
        onClick={
          disabled
            ? undefined
            : (event: React.MouseEvent<HTMLElement>) => {
                onClick?.(event);
                if (!event.defaultPrevented) {
                  native.onPress?.(event);
                }
              }
        }
        href={href}
      >
        {children}
      </Element>
    );
  }) as ShimComponent<HTMLElement>;
}

export const View = createBox('div', 'rn-view');
export const KeyboardAvoidingView = View;
export const SafeAreaView = View;

export const Text = React.forwardRef<HTMLElement, AnyProps>(function Text(props, ref) {
  const { rest, native } = omitNativeProps(props);
  const { children, className, style, 'aria-level': ariaLevel, ...domProps } = rest;
  const flattened = flattenStyle(style);
  // display/orient/overflow live in the zero-specificity `.rn-clamp` rule, not
  // inline: an inline `display` beat every responsive utility, so a clamped
  // <Text className="md:hidden"> stayed visible on desktop.
  const clamped = typeof native.numberOfLines === 'number';
  const lineClamp = clamped ? ({ WebkitLineClamp: native.numberOfLines } as CSSProperties) : undefined;

  return (
    <span
      {...domProps}
      {...ariaRoleProps(native.accessibilityRole, ariaLevel)}
      aria-label={native.accessibilityLabel ?? domProps['aria-label']}
      data-testid={native.testID}
      ref={ref}
      style={{ ...flattened, ...lineClamp }}
      className={cx('rn-text', clamped && 'rn-clamp', native.numberOfLines === 1 && 'rn-clamp-1', className)}
    >
      {children}
    </span>
  );
}) as ShimComponent<HTMLElement>;

// Tracks whether we're already inside a Pressable. RN happily nests
// touchables (backdrop wrapping a card, a card containing buttons, ...), but
// on web a <button> inside a <button> is invalid HTML — it triggers hydration
// errors AND the inner control's clicks misfire. So the top-level Pressable
// renders a real <button> (keyboard, disabled, form submit all work) while any
// nested Pressable degrades to a <div role="button"> that nests validly.
const PressableNestingContext = React.createContext(false);

export const Pressable = React.forwardRef<HTMLElement, AnyProps>(function Pressable(props, ref) {
  const { rest, native } = omitNativeProps(props);
  const { children, className, disabled, onClick, style, type, ...domProps } = rest;
  const nested = React.useContext(PressableNestingContext);
  // A radio, tab, checkbox or link rendered as a bare <button> was announced as
  // "button", and aria-checked/aria-selected are invalid there without the role.
  const roleProps: { role?: string } = native.accessibilityRole && native.accessibilityRole !== 'button'
    ? ariaRoleProps(native.accessibilityRole, undefined)
    : {};

  const handleClick = disabled
    ? undefined
    : (event: React.MouseEvent<HTMLElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          native.onPress?.(event);
        }
      };

  const content = typeof children === 'function'
    ? children({ pressed: false, hovered: false, focused: false })
    : children;

  const rendered = nested ? (
    <div
      {...domProps}
      aria-disabled={disabled || domProps['aria-disabled'] || undefined}
      aria-label={native.accessibilityLabel ?? domProps['aria-label']}
      data-testid={native.testID}
      ref={ref as any}
      role={domProps.role ?? roleProps.role ?? 'button'}
      // A roving tab stop (radiogroup) passes -1 for the controls it skips.
      tabIndex={disabled ? undefined : (domProps.tabIndex ?? 0)}
      onClick={handleClick}
      onKeyDown={
        disabled
          ? undefined
          : (event: React.KeyboardEvent<HTMLDivElement>) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleClick?.(event as unknown as React.MouseEvent<HTMLElement>);
              }
            }
      }
      style={flattenStyle(style)}
      className={cx('rn-pressable', disabled && 'rn-pressable-disabled', className)}
    >
      {content}
    </div>
  ) : (
    <button
      {...roleProps}
      {...domProps}
      aria-disabled={disabled || domProps['aria-disabled'] || undefined}
      // Without this, every icon-only button in the app (delete, edit, close,
      // open menu) reached a screen reader as an unnamed "button": the prop was
      // destructured out of `rest` but never rendered.
      aria-label={native.accessibilityLabel ?? domProps['aria-label']}
      data-testid={native.testID}
      disabled={disabled}
      ref={ref as any}
      type={type || 'button'}
      onClick={handleClick}
      style={flattenStyle(style)}
      className={cx('rn-pressable', className)}
    >
      {content}
    </button>
  );

  return <PressableNestingContext.Provider value={true}>{rendered}</PressableNestingContext.Provider>;
}) as ShimComponent<HTMLElement>;

export const TouchableOpacity = Pressable;
export const TouchableHighlight = Pressable;

/** The RN scroll payload: offset plus content and viewport sizes. */
function scrollMetrics(node: HTMLElement): NativeScrollEvent {
  return {
    contentOffset: { x: node.scrollLeft, y: node.scrollTop },
    contentSize: { width: node.scrollWidth, height: node.scrollHeight },
    layoutMeasurement: { width: node.clientWidth, height: node.clientHeight },
  };
}

export type ScrollViewHandle = {
  scrollTo: (options: { x?: number; y?: number; animated?: boolean }) => void;
  scrollToEnd: (options?: { animated?: boolean }) => void;
};
/** RN code types refs as `useRef<ScrollView>(…)`; the instance is the handle. */
export type ScrollView = ScrollViewHandle;

export const ScrollView = React.forwardRef<ScrollViewHandle, AnyProps>(function ScrollView(props, ref) {
  const { rest, native } = omitNativeProps(props);
  const {
    children,
    className,
    horizontal,
    style,
    onScroll,
    scrollEventThrottle,
    // RN-only scroll props — consumed here so they don't leak onto the DOM node
    // (React warns about each) and so paging/snap actually work on web.
    pagingEnabled,
    snapToInterval,
    snapToAlignment,
    snapToOffsets,
    decelerationRate,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
    onScrollBeginDrag,
    onScrollEndDrag,
    ...domProps
  } = rest;
  const innerRef = React.useRef<HTMLDivElement>(null);
  const snap = Boolean(pagingEnabled || snapToInterval || snapToOffsets);

  React.useImperativeHandle(ref, () => ({
    scrollTo: ({ x, y, animated = true }) => {
      innerRef.current?.scrollTo({
        left: x,
        top: y,
        behavior: animated ? 'smooth' : 'auto',
      });
    },
    scrollToEnd: ({ animated = true } = {}) => {
      const node = innerRef.current;
      if (!node) return;
      node.scrollTo({
        left: horizontal ? node.scrollWidth : undefined,
        top: horizontal ? undefined : node.scrollHeight,
        behavior: animated ? 'smooth' : 'auto',
      });
    },
  }), [horizontal]);

  // The web has no momentum-scroll lifecycle; approximate "scroll ended" by
  // firing the end handlers once scrolling has been idle briefly. This is what
  // makes swipe-driven carousels update their active index/height on web.
  const endHandlersRef = useRef({ onMomentumScrollEnd, onScrollEndDrag });
  endHandlersRef.current = { onMomentumScrollEnd, onScrollEndDrag };
  useEffect(() => {
    const node = innerRef.current;
    if (!node) return;
    const { onMomentumScrollEnd: end, onScrollEndDrag: drag } = endHandlersRef.current;
    if (!end && !drag) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleScroll = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const evt = { nativeEvent: scrollMetrics(node) };
        endHandlersRef.current.onScrollEndDrag?.(evt);
        endHandlersRef.current.onMomentumScrollEnd?.(evt);
      }, 120);
    };
    node.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      node.removeEventListener('scroll', handleScroll);
    };
  }, [Boolean(onMomentumScrollEnd), Boolean(onScrollEndDrag)]);

  return (
    <div
      {...domProps}
      ref={innerRef}
      className={cx('rn-scroll-view', horizontal && 'rn-scroll-horizontal', className)}
      style={{
        ...flattenStyle(style),
        ...(snap ? { scrollSnapType: horizontal ? 'x mandatory' : 'y mandatory' } : null),
      }}
      onScroll={
        onScroll
          ? (event: React.UIEvent<HTMLDivElement>) => {
              const target = event.currentTarget;
              onScroll({
                ...event,
                nativeEvent: {
                  ...event.nativeEvent,
                  ...scrollMetrics(target),
                },
              });
            }
          : undefined
      }
    >
      <div
        className={cx(
          'rn-scroll-content',
          horizontal && 'rn-scroll-content-horizontal',
          snap && 'rn-scroll-snap',
          native.contentContainerClassName,
        )}
        style={flattenStyle(native.contentContainerStyle)}
      >
        {children}
      </div>
    </div>
  );
}) as ShimComponent<ScrollViewHandle>;

export function FlatList<T>({
  data = [],
  renderItem,
  keyExtractor,
  ListEmptyComponent,
  ListFooterComponent,
  ItemSeparatorComponent,
  className,
  contentContainerStyle,
  style,
  ...props
}: AnyProps & {
  data?: T[];
  renderItem: (info: { item: T; index: number }) => ReactNode;
  keyExtractor?: (item: T, index: number) => string;
}) {
  const items = data || [];
  const footer = ListFooterComponent
    ? (typeof ListFooterComponent === 'function' ? <ListFooterComponent /> : ListFooterComponent)
    : null;

  if (!items.length && ListEmptyComponent) {
    return (
      <ScrollView className={className} contentContainerStyle={contentContainerStyle} style={style} {...props}>
        {typeof ListEmptyComponent === 'function' ? <ListEmptyComponent /> : ListEmptyComponent}
        {footer}
      </ScrollView>
    );
  }

  return (
    <ScrollView className={className} contentContainerStyle={contentContainerStyle} style={style} {...props}>
      {items.map((item, index) => (
        <React.Fragment key={keyExtractor ? keyExtractor(item, index) : index}>
          {renderItem({ item, index })}
          {ItemSeparatorComponent && index < items.length - 1
            ? typeof ItemSeparatorComponent === 'function'
              ? <ItemSeparatorComponent />
              : ItemSeparatorComponent
            : null}
        </React.Fragment>
      ))}
      {footer}
    </ScrollView>
  );
}

export const TextInput = forwardRef<HTMLInputElement | HTMLTextAreaElement, AnyProps>(function TextInput({
  multiline,
  onChangeText,
  value,
  defaultValue,
  placeholderTextColor,
  secureTextEntry,
  keyboardType,
  editable = true,
  accessibilityLabel,
  autoCapitalize,
  blurOnSubmit,
  onSubmitEditing,
  returnKeyType,
  textContentType,
  autoCorrect,
  className,
  style,
  ...props
}, ref) {
  const common = {
    ...props,
    // RN takes a boolean; the DOM attribute is "on"/"off".
    autoCorrect: autoCorrect === false ? 'off' : autoCorrect === true ? 'on' : autoCorrect,
    className: cx('rn-text-input', className),
    'aria-label': accessibilityLabel,
    disabled: !editable,
    autoComplete: props.autoComplete,
    autoCapitalize,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChangeText?.(event.target.value),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      props.onKeyDown?.(event as any);
      if (event.key === 'Enter' && !multiline) {
        onSubmitEditing?.();
      }
    },
    placeholder: props.placeholder,
    style: { ...flattenStyle(style), '--placeholder-color': placeholderTextColor } as CSSProperties,
    value: value ?? defaultValue ?? '',
  };

  if (multiline) {
    return <textarea ref={ref as React.Ref<HTMLTextAreaElement>} {...(common as TextareaHTMLAttributes<HTMLTextAreaElement>)} />;
  }

  return (
    <input
      ref={ref as React.Ref<HTMLInputElement>}
      {...(common as InputHTMLAttributes<HTMLInputElement>)}
      type={
        secureTextEntry ? 'password'
          : keyboardType === 'email-address' ? 'email'
          : keyboardType === 'numeric' ? 'number'
          : keyboardType === 'phone-pad' ? 'tel'
          : 'text'
      }
      // decimal-pad / number-pad stay type=text (a comma must type: „100,50”) but bring
      // up the digit keyboard on a phone — they used to open the letters.
      inputMode={keyboardType === 'decimal-pad' ? 'decimal' : keyboardType === 'number-pad' ? 'numeric' : (common as InputHTMLAttributes<HTMLInputElement>).inputMode}
    />
  );
}) as ShimComponent<HTMLInputElement | HTMLTextAreaElement>;

export function Image({
  source,
  src,
  alt,
  className,
  style,
  resizeMode,
  ...props
}: AnyProps & ImgHTMLAttributes<HTMLImageElement>) {
  const resolvedSrc = src || (typeof source === 'string' ? source : source?.uri);
  return (
    <img
      {...props}
      alt={alt || ''}
      className={cx('rn-image', className)}
      src={resolvedSrc}
      style={{ objectFit: resizeMode === 'contain' ? 'contain' : 'cover', ...flattenStyle(style) }}
    />
  );
}

export function ActivityIndicator({ size = 'small', color = '#2563EB', className, style }: AnyProps) {
  const px = size === 'large' ? 28 : typeof size === 'number' ? size : 18;
  return (
    <span
      className={cx('rn-activity-indicator', className)}
      style={{ width: px, height: px, borderColor: color, ...flattenStyle(style) }}
    />
  );
}

const MODAL_FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]';

export function Modal({
  visible,
  children,
  onRequestClose,
  animationType = 'none',
}: {
  visible?: boolean;
  children?: ReactNode;
  onRequestClose?: () => void;
  // Accepted for RN source compatibility; the web modal always renders as a
  // transparent, instantly-shown overlay.
  transparent?: boolean;
  animationType?: 'none' | 'slide' | 'fade' | string;
  presentationStyle?: string;
  statusBarTranslucent?: boolean;
  onShow?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Keyboard and screen readers: an open modal is a dialog that holds the
  // focus. Focus used to stay on the page behind it (Tab walked the hidden
  // page), and closing it dropped focus on <body>.
  useEffect(() => {
    const node = containerRef.current;
    if (!visible || !node) return undefined;
    const previous = document.activeElement as HTMLElement | null;
    if (!node.querySelector('[role="dialog"], [role="alertdialog"]')) {
      node.setAttribute('role', 'dialog');
      node.setAttribute('aria-modal', 'true');
    }
    // Leaf controls only: the full-screen backdrop is a button that wraps the
    // whole sheet, and must not be the first (or any) Tab stop.
    const items = () => Array.from(node.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE))
      .filter((el) => !el.querySelector(MODAL_FOCUSABLE) && el.getClientRects().length > 0 && !el.hasAttribute('disabled'));
    const timer = window.setTimeout(() => {
      if (node.contains(document.activeElement)) return;
      // A button, not a text field: focusing a field would raise the phone's
      // keyboard the moment a sheet opens.
      const first = node.querySelector<HTMLElement>('[autofocus]')
        ?? items().find((el) => !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
      if (first) first.focus({ preventScroll: true });
      else {
        node.tabIndex = -1;
        node.focus({ preventScroll: true });
      }
    }, 30);
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      // A roving tab stop (radiogroup) marks the options it skips with
      // tabindex -1: they are reached by arrows, not Tab (audit P3-17).
      const list = items().filter((el) => el.getAttribute('tabindex') !== '-1');
      if (!list.length) return;
      event.preventDefault();
      const active = document.activeElement as HTMLElement | null;
      let next: number;
      const index = active ? list.indexOf(active) : -1;
      if (index >= 0) {
        next = event.shiftKey ? (index === 0 ? list.length - 1 : index - 1) : (index === list.length - 1 ? 0 : index + 1);
      } else if (active && node.contains(active)) {
        // Focus is on a skipped option: go on from where it sits in the page.
        const after = list.findIndex((el) => Boolean(active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
        if (event.shiftKey) {
          next = after === -1 ? list.length - 1 : (after === 0 ? list.length - 1 : after - 1);
        } else {
          next = after === -1 ? 0 : after;
        }
      } else {
        next = event.shiftKey ? list.length - 1 : 0;
      }
      list[next].focus();
    };
    node.addEventListener('keydown', trap);
    return () => {
      window.clearTimeout(timer);
      node.removeEventListener('keydown', trap);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !onRequestClose) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onRequestClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [visible, onRequestClose]);

  if (!visible || typeof document === 'undefined') return null;
  // Render into document.body so `position: fixed` resolves against the viewport
  // instead of any ancestor that establishes a containing block (e.g. an element
  // with backdrop-filter/transform/filter such as the blurred app header).
  // animationType drives an entrance animation in CSS (.rn-modal[data-animation]):
  // "slide" → the sheet rises from the bottom, "fade" → it fades/rises in. It
  // was accepted and ignored before, so every modal popped in abruptly.
  return createPortal(<div ref={containerRef} className="rn-modal" data-animation={animationType}>{children}</div>, document.body);
}

export function Switch({ value, onValueChange, disabled, className, accessibilityLabel }: AnyProps) {
  return (
    <input
      className={cx('rn-switch', className)}
      type="checkbox"
      role="switch"
      aria-label={accessibilityLabel}
      aria-checked={!!value}
      checked={!!value}
      disabled={disabled}
      onChange={(event) => onValueChange?.(event.target.checked)}
    />
  );
}

export const StyleSheet = {
  create<T extends Record<string, CSSProperties>>(styles: T): T {
    return styles;
  },
  flatten: flattenStyle,
  absoluteFillObject: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  } as CSSProperties,
  hairlineWidth: 1,
};

export const Platform = {
  OS: 'web',
  select<T>(options: Record<string, T>): T | undefined {
    return options.web ?? options.default;
  },
};

export const Alert = {
  alert(title: string, message?: string, buttons?: Array<{ text?: string; onPress?: () => void; style?: string }>, _options?: { cancelable?: boolean }) {
    const text = [title, message].filter(Boolean).join('\n\n');
    const cancel = buttons?.find((button) => button.style === 'cancel');
    const destructive = buttons?.find((button) => button.style === 'destructive');
    const primary = buttons?.find((button) => button.style !== 'cancel' && button.style !== 'destructive') ?? destructive;

    if (buttons && buttons.length > 1) {
      const confirmed = window.confirm(text);
      (confirmed ? primary : cancel)?.onPress?.();
      return;
    }

    window.alert(text);
    primary?.onPress?.();
  },
};

export const Share = {
  async share({ message, url, title }: { message?: string; url?: string; title?: string }) {
    if (navigator.share) {
      await navigator.share({ title, text: message, url });
      return { action: 'sharedAction' };
    }
    await navigator.clipboard?.writeText(url || message || '');
    return { action: 'sharedAction' };
  },
};

export function useWindowDimensions() {
  const [size, setSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio || 1,
    fontScale: 1,
  }));

  useEffect(() => {
    const onResize = () =>
      setSize({
        width: window.innerWidth,
        height: window.innerHeight,
        scale: window.devicePixelRatio || 1,
        fontScale: 1,
      });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return size;
}

class AnimatedValue {
  value: number;
  constructor(value: number) {
    this.value = value;
  }
  setValue(value: number) {
    this.value = value;
  }
  interpolate() {
    return this.value;
  }
}

export const Animated = {
  Value: AnimatedValue,
  View,
  timing(value: AnimatedValue, config: { toValue: number; duration?: number; delay?: number; easing?: (value: number) => number; useNativeDriver?: boolean }) {
    return {
      start(callback?: (state: { finished: boolean }) => void) {
        value.setValue(config.toValue);
        callback?.({ finished: true });
      },
    };
  },
};

export const Easing = {
  cubic: (value: number) => value,
  in: (fn: (value: number) => number) => fn,
  out: (fn: (value: number) => number) => fn,
};

export type ViewStyle = CSSProperties;
export type TextStyle = CSSProperties;
export type ImageStyle = CSSProperties;
export type StyleProp<T> = T | T[] | null | undefined | false;
export type TextInputProps = AnyProps;
export type PressableProps = AnyProps;
export type ViewProps = AnyProps;
