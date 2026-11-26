import { Flex, Heading, Text } from '@radix-ui/themes';
import type { ReactNode } from 'react';

type Props = {
  /** The path above the title, e.g. ['Runs', '3f2a91c0']. */
  crumbs: string[];
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
};

/** A page's breadcrumb, title, one-line description and actions. */
export default function PageHeader({ crumbs, title, description, actions }: Props) {
  return (
    <Flex justify="between" align="end" gap="4" wrap="wrap" mb="4">
      <div style={{ minWidth: 0 }}>
        <nav aria-label="Breadcrumb" className="label">
          {crumbs.join('  ·  ')}
        </nav>
        <Heading as="h1" size="6" weight="medium" mt="1">
          {title}
        </Heading>
        {description && (
          <Text as="p" size="2" mt="1" style={{ color: 'var(--text-dim)', maxWidth: 760 }}>
            {description}
          </Text>
        )}
      </div>
      {actions && (
        <Flex gap="2" align="center" wrap="wrap">
          {actions}
        </Flex>
      )}
    </Flex>
  );
}
