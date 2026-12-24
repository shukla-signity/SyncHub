import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './button';

describe('Button', () => {
  it('renders a link with button styles when asChild is set (one child for Slot)', () => {
    render(
      <Button asChild loading>
        <a href="/signup">Create an account</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Create an account' });
    expect(link.getAttribute('href')).toBe('/signup');
    expect(link.className).toContain('bg-primary');
  });

  it('disables itself and shows a busy state while loading', () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });
});
