import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import UpdateEmailSignup from './UpdateEmailSignup';

describe('UpdateEmailSignup', () => {
  it('offers three separate email requests with explicit reply confirmation and no preselected enrollment', () => {
    render(<UpdateEmailSignup domain="reply.otzaria.test" />);
    for (const [topic, label] of [['software', 'תוכנה'], ['library', 'ספרייה'], ['plugins', 'תוספים']]) {
      expect(screen.getByRole('link', { name: `הרשמה במייל: עדכוני ${label}` })).toHaveAttribute('href', expect.stringContaining(`mailto:updates-${topic}@reply.otzaria.test?`));
    }
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByText(/כל נושא דורש אישור נפרד/)).toBeInTheDocument();
    expect(screen.getByText(/ההרשמות האחרות יישמרו/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('keeps topic information but does not publish broken signup addresses when disabled', () => {
    render(<UpdateEmailSignup domain={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('אינה זמינה כרגע');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(3);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
