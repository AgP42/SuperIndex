// A small file browser in the Search window (1.4): folders and the .md / .txt
// files, from the internal storage or any card / USB volume (the roots the
// settings' folder picker offers). Tapping a text file opens it in the
// reader: the tablet cannot open those. Read-only: no folder is created here.
import React, {useEffect, useState} from 'react';
import {ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Chip} from '../kit';
import {
  listDirNative,
  listStorageVolumesNative,
  type DirListing,
} from '../../native/fs';
import {fileDocKind} from '../../core/docs/docs';

const INTERNAL = '/storage/emulated/0';

const shortDir = (p: string): string =>
  p
    .replace(/^\/storage\/emulated\/0\/?/, 'Internal storage/')
    .replace(/\/$/, '');

export function FileBrowser(props: {
  cur: string;
  onNavigate: (dir: string) => void;
  onPick: (file: string) => void; // a .md / .txt, full path
  onClose: () => void; // back to the search results
}): React.JSX.Element {
  const z = useSizes();
  const cur = props.cur;
  const [roots, setRoots] = useState<string[]>([INTERNAL]);
  const [entries, setEntries] = useState<DirListing | null>(null);
  const [failed, setFailed] = useState(false); // the folder could not be read

  useEffect(() => {
    listStorageVolumesNative()
      .then(v =>
        setRoots([
          INTERNAL,
          ...v.filter(x => x !== INTERNAL && !x.startsWith(`${INTERNAL}/`)),
        ]),
      )
      .catch(() => undefined); // the internal storage alone
  }, []);
  useEffect(() => {
    let live = true;
    setEntries(null);
    setFailed(false);
    listDirNative(cur)
      .then(l => {
        if (live) {
          setEntries(l ?? []);
          setFailed(l === null);
        }
      })
      .catch(() => {
        if (live) {
          setEntries([]);
          setFailed(true);
        }
      });
    return () => {
      live = false;
    };
  }, [cur]);

  const root =
    roots.find(r => cur === r || cur.startsWith(`${r}/`)) ?? INTERNAL;
  const atRoot = cur === root;
  const up = (): void =>
    props.onNavigate(cur.slice(0, cur.lastIndexOf('/')) || root);
  const shown = (entries ?? []).filter(e => !e.name.startsWith('.'));
  const dirs = shown
    .filter(e => e.isDir)
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b));
  const files = shown
    .filter(e => !e.isDir && fileDocKind(e.name) !== null)
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b));

  return (
    <View style={{flex: 1, borderTopWidth: 1, borderColor: C.line}}>
      <View
        style={{
          paddingHorizontal: z.pad,
          paddingVertical: z.gap,
          borderBottomWidth: 1,
          borderColor: C.faint,
        }}>
        <View style={{flexDirection: 'row', alignItems: 'center'}}>
          <TouchableOpacity
            onPress={props.onClose}
            style={{
              minHeight: z.touch - 6,
              paddingRight: 10,
              justifyContent: 'center',
            }}>
            <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
              ‹ Results
            </Text>
          </TouchableOpacity>
          <Text
            style={{flex: 1, fontSize: z.font, fontWeight: '700', color: C.fg}}
            numberOfLines={1}>
            {shortDir(cur)}
          </Text>
        </View>
        {roots.length > 1 && (
          <View
            style={{flexDirection: 'row', flexWrap: 'wrap', marginTop: z.gap}}>
            {roots.map(r => (
              <Chip
                key={r}
                label={
                  r === INTERNAL
                    ? 'Internal storage'
                    : `Card ${r.slice(r.lastIndexOf('/') + 1)}`
                }
                on={root === r}
                onPress={() => props.onNavigate(r)}
              />
            ))}
          </View>
        )}
      </View>
      <ScrollView>
        {!atRoot && <Row label="↑ Up" onPress={up} />}
        {entries === null ? (
          <Text style={{padding: z.pad, color: C.dim, fontSize: z.font}}>
            Reading…
          </Text>
        ) : failed ? (
          <Text style={{padding: z.pad, color: C.dim, fontSize: z.font}}>
            This folder cannot be read.
          </Text>
        ) : dirs.length + files.length === 0 ? (
          <Text style={{padding: z.pad, color: C.dim, fontSize: z.font}}>
            No folder, no .md or .txt file here.
          </Text>
        ) : (
          <>
            {dirs.map(d => (
              <Row
                key={d}
                label={`▸ ${d}`}
                onPress={() => props.onNavigate(`${cur}/${d}`)}
              />
            ))}
            {files.map(f => (
              <Row
                key={f}
                label={`▪ ${f}`}
                onPress={() => props.onPick(`${cur}/${f}`)}
              />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Row(props: {label: string; onPress: () => void}): React.JSX.Element {
  const z = useSizes();
  return (
    <TouchableOpacity
      onPress={props.onPress}
      style={{
        minHeight: z.touch + 4,
        justifyContent: 'center',
        paddingHorizontal: z.pad,
        borderBottomWidth: 1,
        borderColor: C.faint,
      }}>
      <Text style={{fontSize: z.font, color: C.fg}} numberOfLines={1}>
        {props.label}
      </Text>
    </TouchableOpacity>
  );
}
