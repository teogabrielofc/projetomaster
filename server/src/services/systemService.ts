import { PrismaClient } from '@prisma/client';
import stateManager from '../utils/stateManager';

const prisma = new PrismaClient();

export class SystemService {
  async getGuide() {
    return {
      version: '1.0.0',
      sections: [
        {
          title: 'Getting Started',
          steps: [
            'Create an account or login with social media',
            'Set up your profile and avatar',
            'Browse available games or create your own',
            'Invite friends to play together'
          ]
        },
        {
          title: 'Creating a Game',
          steps: [
            'Select "Create Game" from the menu',
            'Choose game mode and map',
            'Set player limit and password (optional)',
            'Start the server and invite players'
          ]
        },
        {
          title: 'Making Friends',
          steps: [
            'Search for players by nickname or UID',
            'Send friend request',
            'Wait for acceptance',
            'Chat and play together'
          ]
        }
      ]
    };
  }

  async getNotices(area?: string) {
    const customMessage = stateManager.getCustomNoticeMessage();
    const defaultContent = customMessage || 'Start your multiplayer adventure today.';
    
    const notices = [
      {
        id: '1',
        title: 'Welcome to Multiplayer Master!',
        content: defaultContent,
        type: 'info',
        priority: 'high',
        area: 'all',
        created_at: new Date().toISOString()
      },
      {
        id: '2',
        title: 'New Game Mode Available',
        content: 'Check out the new survival mode!',
        type: 'feature',
        priority: 'medium',
        area: 'game',
        created_at: new Date().toISOString()
      }
    ];

    if (area && area !== 'all') {
      return notices.filter(n => n.area === 'all' || n.area === area);
    }

    return notices;
  }

  async getOnlineParams() {
    return {
      onlineParam: [
        { name: 'max_games_per_server', value: '100' },
        { name: 'max_players_per_game', value: '20' },
        { name: 'default_timeout', value: '300' },
        { name: 'chat_max_message_length', value: '500' },
        { name: 'chat_rate_limit', value: '10' },
        { name: 'max_friends', value: '1000' },
        { name: 'friend_request_expiry', value: '7' },
        { name: 'supported_currencies', value: 'USD,EUR,GBP' },
        { name: 'min_purchase', value: '0.99' },
        { name: 'max_purchase', value: '999.99' }
      ]
    };
  }

  async reportException(data: {
    error_type: string;
    error_message: string;
    stack_trace?: string;
    user_id?: string;
    device_info?: string;
    app_version?: string;
    timestamp?: string;
  }) {
    return {
      success: true,
      message: 'Exception reported successfully',
      report_id: `EXC${Date.now()}`
    };
  }
}
