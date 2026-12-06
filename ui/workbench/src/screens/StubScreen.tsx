import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {VStack} from '@astryxdesign/core/VStack';

/** Placeholder for nav targets that are later build-order steps. */
export function StubScreen({title}: {title: string; step?: string}) {
  return (
    <VStack gap={4}>
      <Heading level={1}>{title}</Heading>
      <EmptyState title="Not available yet" description="This section is coming soon." />
    </VStack>
  );
}
