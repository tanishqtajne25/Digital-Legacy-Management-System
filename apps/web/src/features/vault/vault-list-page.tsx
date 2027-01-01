import { Lock, Plus, Search, ShieldAlert } from 'lucide-react';
import { type ReactElement, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Spinner,
} from '../../components/ui/primitives.js';
import { useAssetCategories, useAssets } from './hooks.js';

export function VaultListPage(): ReactElement {
  const [searchParams] = useSearchParams();
  const queryParam = searchParams.get('q') ?? '';
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState(queryParam);

  useEffect(() => {
    setSearchTerm(queryParam);
  }, [queryParam]);

  const categoriesQuery = useAssetCategories();
  const assetsQuery = useAssets();

  const filteredAssets = useMemo(() => {
    const items = assetsQuery.data?.items ?? [];
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      const catOk = selectedCategoryId === 'ALL' || item.categoryId === selectedCategoryId;
      const searchOk =
        q.length === 0 ||
        item.name.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [assetsQuery.data?.items, searchTerm, selectedCategoryId]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            My Digital Asset Vault
          </h1>
          <p className="text-sm text-slate-600">
            Your encrypted digital records, organized by category.
          </p>
        </div>
        <Button asChild>
          <Link to="/vault/new">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Asset
          </Link>
        </Button>
      </div>

      <AlertBanner tone="warning" title="Privacy Notice — Names Are Unencrypted Labels">
        <span className="inline-flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Asset names are shown in navigation and release summaries. Never put account numbers,
          passwords, or seed phrases in the asset name.
        </span>
      </AlertBanner>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-2"
          role="tablist"
          aria-label="Asset categories"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategoryId === 'ALL'}
            onClick={() => setSelectedCategoryId('ALL')}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
              selectedCategoryId === 'ALL'
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            All ({String(assetsQuery.data?.items.length ?? 0)})
          </button>
          {(categoriesQuery.data ?? []).map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={selectedCategoryId === cat.id}
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                selectedCategoryId === cat.id
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-600"
            aria-hidden="true"
          />
          <Input
            aria-label="Filter vault assets"
            placeholder="Filter assets..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {assetsQuery.isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner label="Loading encrypted vault index..." />
        </div>
      ) : assetsQuery.isError ? (
        <AlertBanner tone="danger">
          Could not load your vault assets: {assetsQuery.error.message}
        </AlertBanner>
      ) : filteredAssets.length === 0 ? (
        <EmptyState
          title="No assets match your filter"
          description="Add your first encrypted bank, cloud, crypto, or insurance record to get started."
          action={
            <Button asChild>
              <Link to="/vault/new">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Asset
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredAssets.map((asset) => (
            <Card
              key={asset.id}
              className="flex flex-col justify-between transition-shadow hover:shadow-md"
            >
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{asset.name}</CardTitle>
                    <CardDescription>{asset.categoryName}</CardDescription>
                  </div>
                  <Badge variant="success">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Encrypted
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="font-mono text-xs text-slate-600 select-none">••••••••••••</p>
                <Button asChild variant="outline" size="sm" className="w-full text-indigo-700">
                  <Link to={`/vault/${asset.id}`}>Inspect &amp; Reveal (MFA)</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
