import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StatusBanner } from "./StatusBanner";

describe("StatusBanner", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function renderToast(onDismiss: () => void) {
    render(
      <StatusBanner
        autoDismissMs={12000}
        tone="success"
        icon={null}
        title="Schedule updated"
        detail="Long run moved to Sat, Dec 26."
        actionLabel="Undo"
        onAction={vi.fn()}
        onDismiss={onDismiss}
        variant="toast"
      />
    );
  }

  it("dismisses itself after the delay", () => {
    const onDismiss = vi.fn();
    renderToast(onDismiss);
    act(() => vi.advanceTimersByTime(11999));
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("holds while hovered or focused, then restarts the delay", () => {
    const onDismiss = vi.fn();
    renderToast(onDismiss);
    const toast = screen.getByRole("status");

    fireEvent.pointerEnter(toast);
    act(() => vi.advanceTimersByTime(30000));
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.pointerLeave(toast);
    fireEvent.focus(screen.getByRole("button", { name: "Undo" }));
    act(() => vi.advanceTimersByTime(30000));
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.blur(screen.getByRole("button", { name: "Undo" }));
    act(() => vi.advanceTimersByTime(12000));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
