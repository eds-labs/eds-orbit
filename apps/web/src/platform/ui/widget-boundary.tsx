"use client";

import { Component, type ReactNode } from "react";
import { Alert, Button } from "@/components/ui/primitives";

export class WidgetBoundary extends Component<
  { children: ReactNode; text: { unavailable: string; retry: string } },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    const { text, children } = this.props;
    if (!this.state.failed) return children;
    return (
      <div className="panel">
        <div className="home-card-body">
          <Alert kind="error">{text.unavailable}</Alert>
          <Button
            variant="outline"
            onClick={() => this.setState({ failed: false })}
          >
            {text.retry}
          </Button>
        </div>
      </div>
    );
  }
}
