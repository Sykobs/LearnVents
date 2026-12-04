import { useEffect, useRef, type ReactNode } from 'react';

export function SimulationDialog({ titleId, className, urgent, children }: {
  titleId: string;
  className: string;
  urgent?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    element.querySelector<HTMLElement>('[id="' + titleId + '"]')?.focus();
    return () => element.close();
  }, [titleId]);
  return <dialog ref={dialog} className={'dialog-card simulation-dialog ' + className}
    aria-labelledby={titleId} role={urgent ? 'alertdialog' : undefined}
    onCancel={(event) => event.preventDefault()}>
    {children}
  </dialog>;
}
