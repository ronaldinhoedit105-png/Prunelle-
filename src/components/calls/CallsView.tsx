import React from 'react';
import { Phone, PhoneIncoming, PhoneOutgoing, Users, Video } from 'lucide-react';
import { formatRelativeDay } from '../../lib/firebase';
import type {
  CallSession,
  Conversation,
  GroupCallSession,
  UserPublicProfile,
} from '../../types/prunelle';
import { Avatar } from '../common/Avatar';

interface CallsViewProps {
  callHistory: CallSession[];
  availableGroupCalls?: GroupCallSession[];
  groupConversations?: Conversation[];
  currentProfile: UserPublicProfile;
  usersMap: Record<string, UserPublicProfile>;
  contactUids?: Set<string>;
  globalAnimationsEnabled?: boolean;
  onViewProfile?: (user: UserPublicProfile) => void;
  onStartCall: (
    callType: 'audio' | 'video',
    peer: { uid: string; name: string; photoURL?: string; conversationId?: string }
  ) => void;
  onJoinGroupCall?: (groupCall: GroupCallSession) => void;
  onStartGroupCall?: (conv: Conversation, callType: 'audio' | 'video') => void;
}

export function CallsView({
  callHistory,
  availableGroupCalls = [],
  groupConversations = [],
  currentProfile,
  usersMap,
  contactUids,
  globalAnimationsEnabled = true,
  onViewProfile,
  onStartCall,
  onJoinGroupCall,
  onStartGroupCall,
}: CallsViewProps) {
  const statusLabel: Record<CallSession['status'], string> = {
    ringing: 'En cours',
    accepted: 'Terminé',
    declined: 'Refusé',
    ended: 'Terminé',
    missed: 'Manqué',
  };

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9FA] dark:bg-[#100E14] p-4 sm:p-6 lg:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
            Appels audio, vidéo & groupes
          </h1>
          <p className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
            Appels WebRTC HD avec réduction de bruit, filtres vidéo et réunions de groupe.
          </p>
        </div>

        {/* Active Group Calls to Join */}
        {availableGroupCalls.length > 0 && (
          <div className="bg-white dark:bg-[#17151C] border border-emerald-500/30 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
              <Users className="w-4 h-4" />
              <span>Appels de groupe en cours ({availableGroupCalls.length})</span>
            </div>
            <div className="space-y-2">
              {availableGroupCalls.map((gc) => (
                <div
                  key={gc.id}
                  className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{gc.title}</p>
                    <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      Lancé par {gc.hostName} · {(gc.activeUids || []).length} en ligne
                    </p>
                  </div>
                  {onJoinGroupCall && (
                    <button
                      type="button"
                      onClick={() => onJoinGroupCall(gc)}
                      className="min-h-[36px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0"
                    >
                      Rejoindre
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quick Group Call Starters */}
        {groupConversations.length > 0 && onStartGroupCall && (
          <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl p-4 space-y-3">
            <p className="text-xs font-bold flex items-center gap-1.5 text-[#6B2D5C] dark:text-[#DFB5D5]">
              <Users className="w-4 h-4" />
              <span>Démarrer un appel de groupe</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {groupConversations.slice(0, 6).map((conv) => (
                <div
                  key={conv.id}
                  className="px-3 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-semibold truncate">
                    {conv.title || 'Groupe PRUNELLE'}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onStartGroupCall(conv, 'audio')}
                      className="w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center"
                      title="Appel audio de groupe"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartGroupCall(conv, 'video')}
                      className="w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center"
                      title="Appel vidéo de groupe"
                    >
                      <Video className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl overflow-hidden">
          {callHistory.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-semibold">Aucun appel enregistré</p>
              <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                Ouvrez une discussion avec un contact pour démarrer un appel audio ou vidéo en direct.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/6 dark:divide-white/8">
              {callHistory.map((call) => {
                const isOutgoing = call.callerId === currentProfile.uid;
                const peerId = isOutgoing ? call.calleeId : call.callerId;
                const peer = usersMap[peerId];
                const peerName = isOutgoing ? call.calleeName : call.callerName;
                const peerPhoto =
                  peer?.photoURL || (isOutgoing ? call.calleePhotoURL : call.callerPhotoURL);

                return (
                  <div
                    key={call.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (peer && onViewProfile) onViewProfile(peer);
                        }}
                        className="shrink-0 rounded-full"
                      >
                        <Avatar
                          src={peerPhoto}
                          profile={peer}
                          name={peerName}
                          online={Boolean(peer?.online)}
                          viewerUid={currentProfile.uid}
                          contactUids={contactUids}
                          globalAnimationsEnabled={globalAnimationsEnabled}
                        />
                      </button>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{peerName}</p>
                        <div className="flex items-center gap-1.5 text-xs text-[#6E6474] dark:text-[#9A91A1]">
                          {isOutgoing ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                          )}
                          <span>{call.callType === 'video' ? 'Vidéo' : 'Audio'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{statusLabel[call.status]}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {formatRelativeDay(call.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onStartCall('audio', {
                            uid: peerId,
                            name: peerName,
                            photoURL: peerPhoto,
                            conversationId: call.conversationId,
                          })
                        }
                        className="min-h-[42px] min-w-[42px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                        aria-label={`Rappeler ${peerName} en audio`}
                      >
                        <Phone className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStartCall('video', {
                            uid: peerId,
                            name: peerName,
                            photoURL: peerPhoto,
                            conversationId: call.conversationId,
                          })
                        }
                        className="min-h-[42px] min-w-[42px] rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                        aria-label={`Rappeler ${peerName} en vidéo`}
                      >
                        <Video className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
