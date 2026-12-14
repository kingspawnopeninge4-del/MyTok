import { Modal, View } from 'react-native';

import { UserProfile } from '@/app/user/[id]';
import { closeProfile, useProfileTarget } from '@/lib/profile-modal';

export default function ProfileHost() {
  const userId = useProfileTarget();

  return (
    <Modal
      visible={userId !== null}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={closeProfile}
    >
      <View style={{ flex: 1, backgroundColor: 'black' }}>
        {userId ? (
          <UserProfile key={userId} userId={userId} onBack={closeProfile} />
        ) : null}
      </View>
    </Modal>
  );
}