import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { FaCheck, FaChevronDown } from 'react-icons/fa';

// A reusable replacement for the native <select>, which opens the phone's
// OS picker on Android/touch. It renders the same themed menu used by the
// Watch-page server/language dropdowns: a button trigger plus an absolutely
// positioned listbox. Outside `pointerdown` and Escape close it, so it
// behaves identically on desktop and mobile.
//
// Call sites control layout (width / flex) by wrapping this component or
// passing `className`; the trigger and menu use the global CSS variables,
// so the styling fits every context.

export type ThemedSelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type ThemedSelectProps = {
  value: string;
  options: ThemedSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
  /** Stretch to fill the parent (e.g. a flex row) instead of hugging content. */
  fullWidth?: boolean;
  /** Horizontal alignment of the menu relative to the trigger. */
  align?: 'left' | 'right';
  className?: string;
};

const Root = styled.div<{ $fullWidth: boolean }>`
  position: relative;
  display: ${({ $fullWidth }) => ($fullWidth ? 'flex' : 'inline-flex')};
  ${({ $fullWidth }) => ($fullWidth ? 'flex: 1; min-width: 0;' : '')}
`;

const Trigger = styled.button`
  display: inline-flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 2.25rem;
  padding: 0.4rem 0.85rem;
  font-family: var(--app-font-family);
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--global-text);
  text-align: left;
  cursor: pointer;
  background-color: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-pill);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;

  @media (hover: hover) and (pointer: fine) {
    &:hover:not(:disabled) {
      color: var(--global-text);
      border-color: var(--global-text-muted);
    }
  }
  &:active:not(:disabled) {
    transform: scale(0.98);
  }
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
`;

const TriggerLabel = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Caret = styled.span<{ $open: boolean }>`
  display: inline-flex;
  flex-shrink: 0;
  font-size: 0.65rem;
  opacity: 0.7;
  transition: transform 0.18s var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1));
  transform: rotate(${({ $open }) => ($open ? '180deg' : '0deg')});
`;

const Menu = styled.div<{ $open: boolean; $align: 'left' | 'right' }>`
  position: absolute;
  top: calc(100% + 0.375rem);
  ${({ $align }) => ($align === 'left' ? 'left: 0;' : 'right: 0;')}
  z-index: var(--z-index-dropdown, 40);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 100%;
  padding: 0.25rem;
  max-height: min(60vh, 320px);
  overflow-y: auto;
  overscroll-behavior: contain;
  pointer-events: ${({ $open }) => ($open ? 'auto' : 'none')};
  background-color: var(--global-card-bg);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-lg);
  box-shadow:
    0 4px 6px -1px rgba(0, 0, 0, 0.2),
    0 18px 44px -8px rgba(0, 0, 0, 0.5);
  opacity: ${({ $open }) => ($open ? 1 : 0)};
  transform: ${({ $open }) =>
    $open ? 'translateY(0) scale(1)' : 'translateY(-4px) scale(0.96)'};
  transform-origin: ${({ $align }) =>
    $align === 'left' ? 'top left' : 'top right'};
  transition: ${({ $open }) =>
    $open
      ? 'opacity .16s var(--ease-out), transform .16s var(--ease-out)'
      : 'opacity .12s var(--ease-out), transform .12s var(--ease-out)'};
`;

const MenuItem = styled.button`
  position: relative;
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 2.4rem;
  padding: 0.5rem 0.6rem;
  font-family: inherit;
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--global-text);
  text-align: left;
  cursor: pointer;
  background: none;
  border: none;
  border-radius: var(--radius-sm);

  @media (hover: hover) and (pointer: fine) {
    &:hover:not(:disabled) {
      background-color: var(--global-button-hover-bg);
    }
  }
  &:active:not(:disabled) {
    background-color: var(--primary-accent-dk-tr);
  }
  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
`;

const MenuItemName = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const ItemCheck = styled.span`
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  font-size: 0.85rem;
  color: var(--primary-accent);
`;

export const ThemedSelect: React.FC<ThemedSelectProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  fullWidth = false,
  align = 'left',
  className,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value);

  // Menu closes whenever the value changes (parent re-render).
  useEffect(() => {
    setOpen(false);
  }, [value]);

  // Outside tap/click + Escape close. `pointerdown` (not mousedown) so a touch
  // outside dismisses the menu too — this is the whole point: the themed menu
  // must work on Android/touch, replacing the native <select> OS picker.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node))
        setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <Root ref={rootRef} $fullWidth={fullWidth} className={className}>
      <Trigger
        type='button'
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup='listbox'
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <TriggerLabel>{selected?.label ?? value}</TriggerLabel>
        <Caret $open={open}>
          <FaChevronDown />
        </Caret>
      </Trigger>
      <Menu $open={open} $align={align} role='listbox' aria-label={ariaLabel}>
        {options.map((o) => (
          <MenuItem
            key={o.value}
            type='button'
            role='option'
            aria-selected={o.value === value}
            disabled={o.disabled}
            onClick={() => {
              onChange(o.value);
              setOpen(false);
            }}
          >
            <MenuItemName>{o.label}</MenuItemName>
            {o.value === value && (
              <ItemCheck>
                <FaCheck />
              </ItemCheck>
            )}
          </MenuItem>
        ))}
      </Menu>
    </Root>
  );
};

export default ThemedSelect;
